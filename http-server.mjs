export function runServer(server, { host, port }, name) {
  server.listen(port, host, () => {
    const address = host.includes(':') ? `[${host}]` : host;
    console.log(`${name} at http://${address}:${server.address().port}`);
    process.send?.({ port: server.address().port });
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => server.close());
  }
}
