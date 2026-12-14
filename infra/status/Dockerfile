# The live sync page: a stdlib-only Python server that reads the nodes over RPC and serves index.html and /api/status.
FROM python:3.13-slim-bookworm
ARG UID=1000
RUN useradd -u "$UID" -m status
COPY server.py index.html /app/
USER status
EXPOSE 8080
ENTRYPOINT ["python3", "-u", "/app/server.py"]
