const port = Number(Bun.env.PORT ?? 3000);

const server = Bun.serve({
  port,
  fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/health") {
      return Response.json({ status: "ok", service: "kirifina-server", version: "0.0.1" });
    }
    return Response.json({ error: "not found" }, { status: 404 });
  }
});

console.log(`kirifina server listening on http://localhost:${server.port}`);
