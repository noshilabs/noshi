// The app bridge: while the app runs, it listens on a local socket ($NI_HOME/run/app.sock, mode 0600, in a 0700
// folder; on Windows a named pipe, names::APP_PIPE and a hash of $NI_HOME), and `noshi mcp` hands it every tool call, so
// plans, approvals and the audit log live in the app, where the user is. Newline-delimited JSON-RPC 2.0:
//
//   → {"jsonrpc":"2.0","id":1,"method":"hello","params":{"agent":"claude-code","version":"0.1.0"}}
//   ← {"jsonrpc":"2.0","id":1,"result":{"name":"The New Internet","version":"0.1.0"}}
//   → {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"plan_name_claim","arguments":{…}}}
//   ← {"jsonrpc":"2.0","id":2,"result":{"content":[…],"structuredContent":{…},"isError":false}}
//
// The tools and their results are MCP's (tools.rs, ToolResult::to_call_result). A call may take as long as the user
// takes to approve it. The app serves (serve), `noshi mcp` connects (Client::connect).

use {
  crate::agents::Handler,
  interprocess::local_socket::{
    ListenerOptions, Name,
    tokio::{Listener, Stream, prelude::*},
  },
  ni_core::{
    Error, Result,
    names::{APP_PIPE, APP_SOCKET, PRODUCT},
  },
  serde_json::{Value, json},
  std::{
    io,
    path::{Path, PathBuf},
    sync::{
      Arc,
      atomic::{AtomicU64, Ordering},
    },
  },
  tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{Mutex, oneshot},
    task::JoinHandle,
  },
};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// A line longer than this (a site's files inline, base64) is refused.
const MAX_LINE: usize = 64 << 20;

/// Where the app listens for a home: the socket's path (Unix) or the pipe's name (Windows).
pub fn address(home: &Path) -> PathBuf {
  if cfg!(windows) {
    // FNV-1a of the home's path: one pipe per home, and a short name
    let home = std::fs::canonicalize(home).unwrap_or_else(|_| home.to_path_buf());
    let hash = home
      .display()
      .to_string()
      .bytes()
      .fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
      });
    PathBuf::from(format!("{APP_PIPE}-{hash:016x}"))
  } else {
    home.join("run").join(APP_SOCKET)
  }
}

fn name(address: &Path) -> io::Result<Name<'static>> {
  #[cfg(windows)]
  {
    use interprocess::local_socket::GenericNamespaced;
    address
      .display()
      .to_string()
      .to_ns_name::<GenericNamespaced>()
      .map(Name::into_owned)
  }
  #[cfg(not(windows))]
  {
    use interprocess::local_socket::GenericFilePath;
    address
      .to_path_buf()
      .to_fs_name::<GenericFilePath>()
      .map(Name::into_owned)
  }
}

fn io_error(what: &Path, err: io::Error) -> Error {
  Error::File {
    path: what.display().to_string(),
    reason: err.to_string(),
  }
}

/// The app's end, while it runs: dropped (or shut down), it stops listening and removes the socket.
pub struct Bridge {
  address: PathBuf,
  stop: Option<oneshot::Sender<()>>,
  task: Option<JoinHandle<()>>,
}

impl Bridge {
  pub fn address(&self) -> &Path {
    &self.address
  }

  /// Stops listening; calls in progress finish.
  pub async fn shutdown(mut self) {
    if let Some(stop) = self.stop.take() {
      let _ = stop.send(());
    }
    if let Some(task) = self.task.take() {
      let _ = task.await;
    }
  }
}

impl Drop for Bridge {
  fn drop(&mut self) {
    if let Some(stop) = self.stop.take() {
      let _ = stop.send(());
    }
  }
}

/// Listens for `noshi mcp` on the home's socket and answers every call with `handler`. Another app already listening
/// there is refused; a socket left by one that crashed is taken over.
pub async fn serve(home: &Path, handler: Arc<dyn Handler>) -> Result<Bridge> {
  let address = address(home);
  #[cfg(unix)]
  if let Some(dir) = address.parent() {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    std::fs::DirBuilder::new()
      .recursive(true)
      .mode(0o700)
      .create(dir)
      .map_err(|err| io_error(dir, err))?;
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
      .map_err(|err| io_error(dir, err))?;
  }
  let listener = match listen(&address) {
    Err(err) if err.kind() == io::ErrorKind::AddrInUse => {
      if Client::connect_to(&address).await.is_ok() {
        return Err(Error::Setup(format!(
          "{PRODUCT} is already listening for agents at {}",
          address.display()
        )));
      }
      // a crashed app's socket: nobody answers it
      #[cfg(unix)]
      let _ = std::fs::remove_file(&address);
      listen(&address).map_err(|err| io_error(&address, err))?
    }
    other => other.map_err(|err| io_error(&address, err))?,
  };
  let (stop, mut stopped) = oneshot::channel();
  let task = tokio::spawn(async move {
    loop {
      tokio::select! {
        _ = &mut stopped => break,
        accepted = listener.accept() => match accepted {
          Ok(stream) => {
            tokio::spawn(connection(stream, handler.clone()));
          }
          Err(err) => eprintln!("noshi bridge: {err}"),
        },
      }
    }
  });
  Ok(Bridge {
    address,
    stop: Some(stop),
    task: Some(task),
  })
}

/// The socket is 0600, in a 0700 folder that keeps everyone else out anyway. Linux sets the mode before bind; macOS
/// can't (no fchmod on a socket: interprocess says Unsupported), so there it is set just after.
fn listen(address: &Path) -> io::Result<Listener> {
  #[cfg(unix)]
  {
    use {
      interprocess::os::unix::local_socket::ListenerOptionsExt, std::os::unix::fs::PermissionsExt,
    };
    match ListenerOptions::new()
      .name(name(address)?)
      .mode(0o600)
      .create_tokio()
    {
      Err(err) if err.kind() == io::ErrorKind::Unsupported => {}
      other => return other,
    }
    let listener = ListenerOptions::new().name(name(address)?).create_tokio()?;
    std::fs::set_permissions(address, std::fs::Permissions::from_mode(0o600))?;
    Ok(listener)
  }
  #[cfg(not(unix))]
  ListenerOptions::new().name(name(address)?).create_tokio()
}

fn reply(id: &Value, result: std::result::Result<Value, (i64, String)>) -> Value {
  match result {
    Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
    Err((code, message)) => {
      json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
    }
  }
}

/// The next line from a stream, its newline included: bytes read past it stay in `pending`. None at the end.
async fn read_line(stream: &Stream, pending: &mut Vec<u8>) -> io::Result<Option<Vec<u8>>> {
  let mut reader = stream;
  loop {
    if let Some(end) = pending.iter().position(|b| *b == b'\n') {
      return Ok(Some(pending.drain(..=end).collect()));
    }
    if pending.len() > MAX_LINE {
      return Err(io::Error::other("a line too long"));
    }
    let mut chunk = [0u8; 16 * 1024];
    let n = reader.read(&mut chunk).await?;
    if n == 0 {
      return Ok(None);
    }
    pending.extend_from_slice(&chunk[..n]);
  }
}

async fn send(stream: &Stream, message: &Value) -> io::Result<()> {
  let mut bytes = serde_json::to_vec(message).map_err(io::Error::other)?;
  bytes.push(b'\n');
  let mut writer = stream;
  writer.write_all(&bytes).await?;
  writer.flush().await
}

/// One `noshi mcp`: its hello, then its calls, one at a time.
async fn connection(stream: Stream, handler: Arc<dyn Handler>) {
  let mut pending = Vec::new();
  let mut agent: Option<String> = None;
  while let Ok(Some(line)) = read_line(&stream, &mut pending).await {
    let message = match serde_json::from_slice::<Value>(&line) {
      Ok(message) => message,
      Err(_) => {
        let answer = reply(&Value::Null, Err((-32700, "Parse error".into())));
        if send(&stream, &answer).await.is_err() {
          return;
        }
        continue;
      }
    };
    let id = message["id"].clone();
    let params = &message["params"];
    let answer = match message["method"].as_str() {
      Some("hello") => match params["agent"].as_str() {
        Some(name) if !name.trim().is_empty() => {
          agent = Some(name.trim().into());
          reply(&id, Ok(json!({ "name": PRODUCT, "version": VERSION })))
        }
        _ => reply(&id, Err((-32602, "hello needs params.agent".into()))),
      },
      Some("tools/call") => match (&agent, params["name"].as_str()) {
        (None, _) => reply(&id, Err((-32600, "Say hello first".into()))),
        (_, None) => reply(&id, Err((-32602, "tools/call needs params.name".into()))),
        (Some(agent), Some(tool)) => {
          let arguments = params["arguments"].as_object().cloned().unwrap_or_default();
          let result = handler.call(agent, tool, arguments).await;
          reply(&id, Ok(result.to_call_result()))
        }
      },
      _ => reply(&id, Err((-32601, "Method not found".into()))),
    };
    // a notification (no id) gets no answer
    if message.get("id").is_none() {
      continue;
    }
    if send(&stream, &answer).await.is_err() {
      return;
    }
  }
}

/// `noshi mcp`'s end: one connection to the app.
pub struct Client {
  stream: Stream,
  /// bytes read past the last answer; held while a request waits for its answer
  pending: Mutex<Vec<u8>>,
  next: AtomicU64,
}

impl Client {
  /// The app, when it runs for this home and answers its hello; None otherwise.
  pub async fn connect(home: &Path, agent: &str) -> Option<Client> {
    let client = Self::connect_to(&address(home)).await.ok()?;
    client
      .request("hello", json!({ "agent": agent, "version": VERSION }))
      .await
      .ok()?;
    Some(client)
  }

  async fn connect_to(address: &Path) -> io::Result<Client> {
    Ok(Client {
      stream: Stream::connect(name(address)?).await?,
      pending: Mutex::new(Vec::new()),
      next: AtomicU64::new(1),
    })
  }

  async fn request(&self, method: &str, params: Value) -> Result<Value> {
    let id = self.next.fetch_add(1, Ordering::Relaxed);
    let request = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
    let lost = |err: io::Error| Error::Unreachable {
      url: "the app".into(),
      reason: err.to_string(),
    };
    let mut pending = self.pending.lock().await;
    send(&self.stream, &request).await.map_err(lost)?;
    let Some(line) = read_line(&self.stream, &mut pending).await.map_err(lost)? else {
      return Err(Error::Unreachable {
        url: "the app".into(),
        reason: "it closed the connection".into(),
      });
    };
    let answer = serde_json::from_slice::<Value>(&line).map_err(|err| Error::BadReply {
      url: "the app".into(),
      reason: err.to_string(),
    })?;
    if answer["id"] != json!(id) {
      return Err(Error::BadReply {
        url: "the app".into(),
        reason: "an answer to another request".into(),
      });
    }
    match (&answer["result"], &answer["error"]) {
      (Value::Null, Value::Null) => Err(Error::BadReply {
        url: "the app".into(),
        reason: "neither a result nor an error".into(),
      }),
      (Value::Null, error) => Err(Error::BadReply {
        url: "the app".into(),
        reason: error["message"].as_str().unwrap_or("an error").into(),
      }),
      (result, _) => Ok(result.clone()),
    }
  }

  /// A tool call, answered by the app: MCP's CallToolResult, as JSON.
  pub async fn call(&self, name: &str, arguments: serde_json::Map<String, Value>) -> Result<Value> {
    self
      .request(
        "tools/call",
        json!({ "name": name, "arguments": arguments }),
      )
      .await
  }
}
