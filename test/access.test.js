// Access control, end to end against a real local MongoDB. See README "Tests".
const { test, before, beforeEach, afterEach, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Listing = require("../models/listing");
const Review = require("../models/review");
const User = require("../models/user");
const { startApp, stopApp, waitFor, client } = require("./helpers");

const dbUrl = process.env.TEST_MONGO_URL || "mongodb://127.0.0.1:27017/comfortcove_test";
// This suite drops its database, so it only ever touches a local *_test one.
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/\w+_test$/.test(dbUrl)) {
  throw new Error("TEST_MONGO_URL must be a local database whose name ends in _test");
}

let app, owner, other, ownerId, otherId, listing, otherListing, review;
const anon = client();

async function ensureApp() {
  if (app && app.exitCode === null) return;
  app = startApp({ ATLASDB_URL: dbUrl });
  await waitFor(app, "/listings");
}

const fields = (title, extra = {}) => ({
  "listing[title]": title,
  "listing[description]": "d",
  "listing[location]": "Delhi",
  "listing[country]": "India",
  "listing[price]": "100",
  ...extra,
});
const reviewFields = { "review[rating]": "5", "review[comment]": "c" };
const uploads = () => app.output.split("STUB_UPLOAD").length - 1;

async function signUp(name) {
  const user = client();
  const res = await user("POST", "/signup", {
    form: { username: name, email: `${name}@private.example`, password: "pw-for-tests" },
  });
  assert.equal(res.location, "/listings", `sign up ${name}`);
  const { _id } = await User.findOne({ username: name });
  return [user, _id];
}

// Nothing was created, changed or removed since the fixture was built.
async function assertUntouched() {
  const listings = await Listing.find().sort("title").lean();
  assert.deepEqual(listings.map((l) => l.title), ["fixture", "second"]);
  assert.ok(listings[0].owner.equals(ownerId), "owner unchanged");
  assert.deepEqual(listings[0].reviews.map(String), [review.id]);
  assert.deepEqual((await Review.find().lean()).map((r) => String(r._id)), [review.id]);
}

before(async () => {
  await mongoose.connect(dbUrl);
  await mongoose.connection.dropDatabase();
  await ensureApp();
  [owner, ownerId] = await signUp("owner");
  [other, otherId] = await signUp("other");
});

beforeEach(async () => {
  await ensureApp();
  await Listing.collection.deleteMany({});
  await Review.collection.deleteMany({});
  review = await Review.create({ comment: "by owner", rating: 4, author: ownerId });
  const base = {
    description: "d",
    location: "Delhi",
    country: "India",
    price: 100,
    owner: ownerId,
    image: { url: "https://example.invalid/upload/a.jpg", filename: "a" },
    geometry: { type: "Point", coordinates: [77, 28] },
  };
  listing = await Listing.create({ ...base, title: "fixture", reviews: [review._id] });
  otherListing = await Listing.create({ ...base, title: "second", owner: otherId });
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(app.exitCode, null, `server process died:\n${app.output.slice(-1500)}`);
});

after(async () => {
  await stopApp(app);
  await mongoose.disconnect();
});

describe("logged out", () => {
  const toLogin = (res) => {
    assert.equal(res.status, 302);
    assert.equal(res.location, "/login");
  };

  test("cannot open the new or edit forms", async () => {
    toLogin(await anon("GET", "/listings/new"));
    toLogin(await anon("GET", `/listings/${listing.id}/edit`));
  });

  test("cannot create a listing, and nothing is uploaded", async () => {
    const count = uploads();
    toLogin(await anon("POST", "/listings", { multipart: fields("intruder") }));
    toLogin(await anon("POST", "/listings", { form: fields("intruder") }));
    await assertUntouched();
    assert.equal(uploads(), count);
  });

  test("cannot edit a listing", async () => {
    toLogin(await anon("POST", `/listings/${listing.id}?_method=PUT`, { form: fields("hacked") }));
    toLogin(await anon("PUT", `/listings/${listing.id}`, { multipart: fields("hacked") }));
    await assertUntouched();
  });

  test("cannot delete a listing", async () => {
    toLogin(await anon("POST", `/listings/${listing.id}?_method=DELETE`));
    toLogin(await anon("DELETE", `/listings/${listing.id}`));
    await assertUntouched();
  });

  test("cannot create or delete a review", async () => {
    toLogin(await anon("POST", `/listings/${listing.id}/reviews`, { form: reviewFields }));
    toLogin(await anon("DELETE", `/listings/${listing.id}/reviews/${review.id}`));
    await assertUntouched();
  });

  test("bad ids are sent to login, not into the database", async () => {
    for (const id of ["nonsense", String(new mongoose.Types.ObjectId())]) {
      toLogin(await anon("DELETE", `/listings/${id}`));
      toLogin(await anon("DELETE", `/listings/${id}/reviews/${id}`));
    }
  });
});

describe("logged in as someone else", () => {
  const refused = (res) => {
    assert.equal(res.status, 302);
    assert.equal(res.location, `/listings/${listing.id}`);
  };

  test("cannot open the edit form", async () => {
    refused(await other("GET", `/listings/${listing.id}/edit`));
  });

  test("cannot edit the listing, and nothing is uploaded", async () => {
    const count = uploads();
    refused(await other("PUT", `/listings/${listing.id}`, { multipart: fields("hacked") }));
    await assertUntouched();
    assert.equal(uploads(), count);
  });

  test("cannot delete the listing", async () => {
    refused(await other("DELETE", `/listings/${listing.id}`));
    await assertUntouched();
  });

  test("cannot delete another user's review", async () => {
    refused(await other("DELETE", `/listings/${listing.id}/reviews/${review.id}`));
    await assertUntouched();
  });

  test("cannot create content in another user's name", async () => {
    let res = await other("POST", "/listings", {
      multipart: fields("forged", { "listing[owner]": String(ownerId) }),
    });
    assert.equal(res.status, 400);
    res = await other("POST", `/listings/${listing.id}/reviews`, {
      form: { ...reviewFields, "review[author]": String(ownerId) },
    });
    assert.equal(res.status, 400);
    await assertUntouched();
  });

  test("an author cannot delete a review through a different listing", async () => {
    const res = await owner("DELETE", `/listings/${otherListing.id}/reviews/${review.id}`);
    assert.equal(res.status, 302);
    await assertUntouched();
  });

  test("missing or malformed ids do not crash the server", async () => {
    for (const id of ["nonsense", String(new mongoose.Types.ObjectId())]) {
      for (const [method, url] of [
        ["GET", `/listings/${id}`],
        ["GET", `/listings/${id}/edit`],
        ["DELETE", `/listings/${id}`],
        ["DELETE", `/listings/${listing.id}/reviews/${id}`],
      ]) {
        const res = await other(method, url);
        assert.ok([302, 404].includes(res.status), `${method} ${url} gave ${res.status}`);
      }
      const res = await other("POST", `/listings/${id}/reviews`, { form: reviewFields });
      assert.ok([302, 404].includes(res.status), `review on ${id} gave ${res.status}`);
    }
    await assertUntouched();
  });
});

describe("the rightful user still can", () => {
  test("create, edit and delete a listing", async () => {
    let res = await other("POST", "/listings", { multipart: fields("mine") });
    assert.equal(res.location, "/listings");
    const mine = await Listing.findOne({ title: "mine" });
    assert.ok(mine.owner.equals(otherId));
    assert.equal((await other("GET", `/listings/${mine.id}/edit`)).status, 200);
    res = await other("PUT", `/listings/${mine.id}`, { form: fields("renamed") });
    assert.equal(res.location, `/listings/${mine.id}`);
    assert.equal((await Listing.findById(mine.id)).title, "renamed");
    await other("DELETE", `/listings/${mine.id}`);
    assert.equal(await Listing.findById(mine.id), null);
  });

  test("create and delete their own review", async () => {
    await other("POST", `/listings/${listing.id}/reviews`, { form: reviewFields });
    const mine = await Review.findOne({ author: otherId });
    assert.ok(mine);
    await other("DELETE", `/listings/${listing.id}/reviews/${mine.id}`);
    await assertUntouched();
  });

  test("deleting a listing removes its reviews", async () => {
    await owner("DELETE", `/listings/${listing.id}`);
    assert.equal(await Listing.findById(listing.id), null);
    assert.equal(await Review.countDocuments(), 0);
  });

  test("be returned to the page they asked for after logging in", async () => {
    const visitor = client();
    await visitor("GET", "/listings/new");
    const res = await visitor("POST", "/login", {
      form: { username: "owner", password: "pw-for-tests" },
    });
    assert.equal(res.location, "/listings/new");
  });
});

describe("pages", () => {
  test("a listing page does not expose emails or password data", async () => {
    const { status, text } = await anon("GET", `/listings/${listing.id}`);
    assert.equal(status, 200);
    assert.doesNotMatch(text, /@private\.example|"salt"|"hash"/);
  });

  test("listing text cannot inject script into the page", async () => {
    const payload = "</script><script>alert(1)</script>";
    await Listing.updateOne({ _id: listing._id }, { title: payload, description: payload });
    const { text } = await anon("GET", `/listings/${listing.id}`);
    assert.ok(!text.includes("<script>alert(1)"));
  });

  test("a listing whose owner account is gone still renders", async () => {
    await Listing.updateOne({ _id: listing._id }, { owner: new mongoose.Types.ObjectId() });
    assert.equal((await anon("GET", `/listings/${listing.id}`)).status, 200);
    assert.equal((await other("DELETE", `/listings/${listing.id}`)).status, 302);
    assert.ok(await Listing.findById(listing.id));
  });

  test("only the author is offered a review's delete button", async () => {
    const form = `/reviews/${review.id}?_method=DELETE`;
    assert.ok((await owner("GET", `/listings/${listing.id}`)).text.includes(form));
    assert.ok(!(await other("GET", `/listings/${listing.id}`)).text.includes(form));
  });

  test("a location that cannot be geocoded is reported, not a 500", async () => {
    for (const location of ["nowhere", "geocoder-down"]) {
      const res = await other("POST", "/listings", {
        multipart: fields("lost", { "listing[location]": location }),
      });
      assert.equal(res.status, 302, location);
      assert.equal(res.location, "/listings/new", location);
    }
    await assertUntouched();
  });
});
