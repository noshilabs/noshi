// The MCP server (`noshi mcp`), over stdio, with the official Rust SDK (rmcp): the tools of tools.rs and nothing else.
// Each call goes to the app when it runs for this home (bridge.rs: the user sees and approves agents' requests
// there), and to the handler here otherwise. stdout carries the protocol only; logs go to stderr.

use {
  crate::{
    agents::{Handler, ToolResult, absolute_paths},
    bridge::{self, VERSION},
    tools::{self, INSTRUCTIONS, ToolDef},
  },
  ni_core::names::{MCP_SERVER, PRODUCT},
  rmcp::{
    ErrorData, RoleServer, ServerHandler, ServiceExt,
    model::{
      CallToolRequestParams, CallToolResponse, CallToolResult, Implementation, ListToolsResult,
      PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool, ToolAnnotations,
    },
    service::{MaybeSendFuture, RequestContext},
  },
  serde_json::{Map, Value},
  std::{future::Future, path::PathBuf, sync::Arc},
};

/// The tool's MCP definition.
pub fn tool(definition: &ToolDef) -> Tool {
  let object =
    |schema: &Value| -> Map<String, Value> { schema.as_object().cloned().unwrap_or_default() };
  Tool::new(
    definition.name,
    definition.description.clone(),
    Arc::new(object(&definition.input)),
  )
  .with_title(definition.title)
  .with_raw_output_schema(Arc::new(object(&definition.output)))
  .with_annotations(
    ToolAnnotations::with_title(definition.title)
      .read_only(definition.read_only)
      .destructive(definition.spends)
      .idempotent(definition.read_only)
      .open_world(true),
  )
}

/// `noshi mcp`: one agent's session.
pub struct McpServer {
  handler: Arc<dyn Handler>,
  agent: String,
  /// the home whose app takes the calls while it runs; None never hands them over
  app: Option<PathBuf>,
  tools: Vec<Tool>,
}

impl McpServer {
  pub fn new(handler: Arc<dyn Handler>, agent: &str, app: Option<PathBuf>) -> Self {
    Self {
      handler,
      agent: agent.into(),
      app,
      tools: tools::catalog().iter().map(tool).collect(),
    }
  }

  /// One call: to the app if it runs, here otherwise. Errors reach the agent as a tool error it can read.
  pub async fn call(&self, name: &str, arguments: Map<String, Value>) -> Value {
    if let Some(home) = &self.app
      && let Some(app) = bridge::Client::connect(home, &self.agent).await
    {
      eprintln!("noshi mcp: {} → the app: {name}", self.agent);
      // a relative path is the agent's, from this folder: the app runs in another
      let arguments = match absolute_paths(arguments) {
        Ok(arguments) => arguments,
        Err(err) => return ToolResult::error(&err).to_call_result(),
      };
      return match app.call(name, arguments).await {
        Ok(result) => result,
        Err(err) => ToolResult::error(&err).to_call_result(),
      };
    }
    let result = self.handler.call(&self.agent, name, arguments).await;
    eprintln!(
      "noshi mcp: {}: {name}{}",
      self.agent,
      if result.is_error {
        format!(" failed: {}", result.value["error"].as_str().unwrap_or("?"))
      } else {
        String::new()
      }
    );
    result.to_call_result()
  }

  /// Serves MCP on stdin and stdout until the client goes away.
  pub async fn serve_stdio(self) -> ni_core::Result<()> {
    let running = self
      .serve(rmcp::transport::stdio())
      .await
      .map_err(|err| ni_core::Error::Setup(format!("MCP: {err}")))?;
    running
      .waiting()
      .await
      .map_err(|err| ni_core::Error::Bug(err.to_string()))?;
    Ok(())
  }
}

impl ServerHandler for McpServer {
  fn get_info(&self) -> ServerConfig {
    ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
      .with_server_info(Implementation::new(MCP_SERVER, VERSION).with_title(PRODUCT))
      .with_instructions(INSTRUCTIONS)
  }

  fn list_tools(
    &self,
    _request: Option<PaginatedRequestParams>,
    _context: RequestContext<RoleServer>,
  ) -> impl Future<Output = Result<ListToolsResult, ErrorData>> + MaybeSendFuture + '_ {
    std::future::ready(Ok(ListToolsResult::with_all_items(self.tools.clone())))
  }

  async fn call_tool(
    &self,
    request: CallToolRequestParams,
    _context: RequestContext<RoleServer>,
  ) -> Result<CallToolResponse, ErrorData> {
    let name = request.name.to_string();
    if tools::find(&name).is_none() {
      return Err(ErrorData::invalid_params(
        format!("Unknown tool: {name}"),
        None,
      ));
    }
    let result = self
      .call(&name, request.arguments.unwrap_or_default())
      .await;
    serde_json::from_value::<CallToolResult>(result)
      .map(CallToolResponse::Complete)
      .map_err(|err| ErrorData::internal_error(err.to_string(), None))
  }
}
