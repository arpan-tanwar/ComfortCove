const { spawn } = require("child_process");
const path = require("path");

const root = path.join(__dirname, "..");
const port = process.env.TEST_PORT || 3919;
const base = `http://127.0.0.1:${port}`;
// Shaped like a Mapbox public token so the SDK accepts it; it grants nothing.
const fakeMapToken = `pk.${Buffer.from('{"u":"test","a":"test"}').toString("base64url")}.test`;

// The app runs with only these variables, so a developer's .env cannot leak in:
// dotenv never overrides a variable that is already set, even to "".
function startApp(env) {
  const child = spawn(process.execPath, ["-r", "./test/stubs.js", "app.js"], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "test",
      PORT: String(port),
      SECRET: "test-only-secret",
      MAP_TOKEN: fakeMapToken,
      CLOUD_NAME: "test",
      CLOUD_API_KEY: "test",
      CLOUD_API_SECRET: "test",
      ...env,
    },
  });
  child.output = "";
  child.stdout.on("data", (d) => (child.output += d));
  child.stderr.on("data", (d) => (child.output += d));
  return child;
}

async function stopApp(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  await exited;
}

async function waitFor(child, url, status = 200) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(base + url, { signal: AbortSignal.timeout(2000) });
      if (res.status === status) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`app did not answer ${status} on ${url}:\n${child.output}`);
}

// A minimal browser: keeps the session cookie and does not follow redirects.
function client() {
  let cookie = "";
  return async function request(method, url, { form, multipart } = {}) {
    const headers = cookie ? { cookie } : {};
    let body;
    if (form) body = new URLSearchParams(form);
    if (multipart) {
      body = new FormData();
      for (const [key, value] of Object.entries(multipart)) body.append(key, value);
      body.append("listing[image]", new Blob(["x"], { type: "image/png" }), "x.png");
    }
    const res = await fetch(base + url, {
      method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return { status: res.status, location: res.headers.get("location"), text: await res.text() };
  };
}

module.exports = { startApp, stopApp, waitFor, client, base };
