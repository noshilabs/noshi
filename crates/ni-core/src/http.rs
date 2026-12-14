// HTTP behind a trait, so every client here runs on reqwest (rustls, no OpenSSL) natively, on the host's fetch in a
// WebAssembly build, and on fakes in tests. Bodies are bytes as they came: nothing decompresses on the way, so an
// inscription's content and its Content-Encoding reach ni-protocol's strict decoder as ord served them.

use crate::error::Result;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Method {
  Get,
  Post,
}

#[derive(Clone, Debug)]
pub struct Request {
  pub method: Method,
  pub url: String,
  pub headers: Vec<(String, String)>,
  pub body: Option<Vec<u8>>,
}

impl Request {
  pub fn get(url: impl Into<String>) -> Self {
    Self {
      method: Method::Get,
      url: url.into(),
      headers: Vec::new(),
      body: None,
    }
  }

  pub fn post(url: impl Into<String>, content_type: &str, body: Vec<u8>) -> Self {
    Self {
      method: Method::Post,
      url: url.into(),
      headers: vec![("Content-Type".into(), content_type.into())],
      body: Some(body),
    }
  }

  pub fn header(mut self, name: &str, value: &str) -> Self {
    self.headers.push((name.into(), value.into()));
    self
  }
}

#[derive(Clone, Debug)]
pub struct Response {
  pub status: u16,
  /// names lowercased
  pub headers: Vec<(String, String)>,
  pub body: Vec<u8>,
}

impl Response {
  pub fn header(&self, name: &str) -> Option<&str> {
    let name = name.to_ascii_lowercase();
    self
      .headers
      .iter()
      .find(|(n, _)| *n == name)
      .map(|(_, v)| v.as_str())
  }

  pub fn ok(&self) -> bool {
    (200..300).contains(&self.status)
  }

  pub fn text(&self) -> String {
    String::from_utf8_lossy(&self.body).into_owned()
  }
}

#[cfg_attr(not(target_arch = "wasm32"), async_trait::async_trait)]
#[cfg_attr(target_arch = "wasm32", async_trait::async_trait(?Send))]
pub trait Http: Send + Sync {
  /// Sends a request. Any answer is Ok, even a 500; only getting none is an error (Error::Unreachable).
  async fn send(&self, request: Request) -> Result<Response>;
}

/// reqwest with timeouts: 10 seconds to connect, 60 for a whole request. HTTPS trusts the system's certificate
/// authorities, or Mozilla's when the system has none (a minimal container, a static binary).
#[cfg(feature = "native")]
pub struct ReqwestHttp {
  client: reqwest::Client,
}

#[cfg(feature = "native")]
impl ReqwestHttp {
  pub fn new() -> Result<Self> {
    let builder = || {
      reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(60))
        .user_agent(concat!("ni-core/", env!("CARGO_PKG_VERSION")))
    };
    let client = match builder().build() {
      Ok(client) => client,
      Err(_) => builder()
        .tls_certs_only(
          webpki_root_certs::TLS_SERVER_ROOT_CERTS
            .iter()
            .filter_map(|der| reqwest::Certificate::from_der(der.as_ref()).ok()),
        )
        .build()
        .map_err(|err| crate::Error::Setup(format!("HTTP client: {err}")))?,
    };
    Ok(Self { client })
  }
}

#[cfg(feature = "native")]
#[async_trait::async_trait]
impl Http for ReqwestHttp {
  async fn send(&self, request: Request) -> Result<Response> {
    let unreachable = |err: reqwest::Error| crate::Error::Unreachable {
      url: request.url.clone(),
      reason: if err.is_timeout() {
        "it timed out".into()
      } else if err.is_connect() {
        "no connection (is the server up, and the address right?)".into()
      } else {
        // reqwest's own words and their causes, without the URL it repeats
        let mut causes = Vec::new();
        let mut source = std::error::Error::source(&err);
        while let Some(cause) = source {
          causes.push(cause.to_string());
          source = cause.source();
        }
        let mut reason = err.without_url().to_string();
        for cause in causes {
          reason = format!("{reason}: {cause}");
        }
        reason
      },
    };
    let mut builder = match request.method {
      Method::Get => self.client.get(&request.url),
      Method::Post => self.client.post(&request.url),
    };
    for (name, value) in &request.headers {
      builder = builder.header(name, value);
    }
    if let Some(body) = request.body.clone() {
      builder = builder.body(body);
    }
    let response = builder.send().await.map_err(unreachable)?;
    let status = response.status().as_u16();
    let headers = response
      .headers()
      .iter()
      .filter_map(|(name, value)| {
        Some((
          name.as_str().to_ascii_lowercase(),
          value.to_str().ok()?.to_string(),
        ))
      })
      .collect();
    let body = response.bytes().await.map_err(unreachable)?.to_vec();
    Ok(Response {
      status,
      headers,
      body,
    })
  }
}
