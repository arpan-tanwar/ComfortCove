// Behaviour when the services the app depends on are missing or unreachable.
const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { startApp, stopApp, waitFor, base } = require("./helpers");

const dbUrl = process.env.TEST_MONGO_URL || "mongodb://127.0.0.1:27017/comfortcove_test";
let app;
afterEach(() => stopApp(app));

test("stays up and answers 503 when the database is unreachable", async () => {
  // Nothing listens on port 1; the short timeout makes the first attempt fail fast.
  app = startApp({ ATLASDB_URL: "mongodb://127.0.0.1:1/x?serverSelectionTimeoutMS=500" });
  await waitFor(app, "/css/style.css");
  const res = await fetch(`${base}/listings`);
  assert.equal(res.status, 503);
  assert.match(await res.text(), /cannot reach its database/);
  assert.match(app.output, /Database connection failed, retrying/);
  assert.equal(app.exitCode, null);
});

test("stays up when the database host name no longer exists", async () => {
  app = startApp({ ATLASDB_URL: "mongodb+srv://u:p@deleted-cluster.example.invalid/x" });
  await waitFor(app, "/listings", 503);
  assert.equal(app.exitCode, null);
});

test("serves pages without a Mapbox token or Cloudinary keys", async () => {
  app = startApp({
    ATLASDB_URL: dbUrl,
    MAP_TOKEN: "",
    CLOUD_NAME: "",
    CLOUD_API_KEY: "",
    CLOUD_API_SECRET: "",
  });
  await waitFor(app, "/listings");
  assert.match(app.output, /MAP_TOKEN is not set/);
});

test("session cookie is Secure and SameSite=Lax behind an HTTPS proxy", async () => {
  app = startApp({ ATLASDB_URL: dbUrl });
  await waitFor(app, "/listings");
  const res = await fetch(`${base}/signup`, { headers: { "x-forwarded-proto": "https" } });
  const cookie = res.headers.get("set-cookie");
  assert.match(cookie, /; Secure/);
  assert.match(cookie, /; SameSite=Lax/);
});

test("refuses to start, naming the variable, without SECRET", async () => {
  app = startApp({ ATLASDB_URL: dbUrl, SECRET: "" });
  const code = await new Promise((resolve) => app.once("close", resolve));
  assert.equal(code, 1);
  assert.match(app.output, /Missing required environment variables: SECRET/);
});
