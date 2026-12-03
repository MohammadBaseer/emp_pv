import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 4000);

const server = createApp().listen(port, (error?: Error) => {
  if (error) throw error;
  console.log(`API listening on http://localhost:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close());
}
