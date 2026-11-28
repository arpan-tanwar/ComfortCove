if (process.env.NODE_ENV != "production") {
  require("dotenv").config();
}

const express = require("express");
const app = express();
const mongoose = require("mongoose");
const { setTimeout: sleep } = require("timers/promises");
const path = require("path");
const methodOverride = require("method-override");
const ejsMate = require("ejs-mate");
const port = process.env.PORT || 8080;
const dbUrl = process.env.ATLASDB_URL;
const ExpressError = require("./utils/ExpressError.js");
const session = require("express-session");
const MongoStore = require("connect-mongo");
const flash = require("connect-flash");
const passport = require("passport");
const LocalStrategy = require("passport-local");
const User = require("./models/user.js");

const listingRouter = require("./routes/listing.js");
const reviewRouter = require("./routes/review.js");
const userRouter = require("./routes/user.js");

const missing = ["ATLASDB_URL", "SECRET"].filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
for (const name of ["MAP_TOKEN", "CLOUD_NAME", "CLOUD_API_KEY", "CLOUD_API_SECRET"]) {
  if (!process.env[name]) {
    console.warn(`${name} is not set: maps or image uploads will not work.`);
  }
}

// Retries until the database answers, so that a paused or unreachable cluster
// shows an error page instead of crashing the process.
let firstAttemptDone;
const firstAttempt = new Promise((resolve) => (firstAttemptDone = resolve));
async function connectToDb() {
  for (;;) {
    try {
      await mongoose.connect(dbUrl);
      console.log("Connected to DB");
      firstAttemptDone();
      return mongoose.connection.getClient();
    } catch (err) {
      console.error("Database connection failed, retrying in 10s:", err.message);
      firstAttemptDone();
      await sleep(10000);
    }
  }
}
const dbClient = connectToDb();

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "/views"));
app.use(express.urlencoded({ extended: true }));
app.use(methodOverride("_method"));
app.engine("ejs", ejsMate);
app.use(express.static(path.join(__dirname, "/public")));

// Everything below needs the database. Right after a cold start, wait for it.
app.use(async (req, res, next) => {
  await Promise.race([firstAttempt, sleep(10000, null, { ref: false })]);
  if (mongoose.connection.readyState === 1) return next();
  res
    .status(503)
    .set("Retry-After", "30")
    .send("ComfortCove cannot reach its database. Please try again shortly.");
});

const store = MongoStore.create({
  clientPromise: dbClient,
  crypto: {
    secret: process.env.SECRET,
  },
  touchAfter: 24 * 3600,
});

store.on("error", (err) => {
  console.log("ERROR in MONGO SESSION STORE", err);
});

const sessionOptions = {
  store,
  secret: process.env.SECRET,
  resave: false,
  saveUninitialized: true,
  cookie: {
    expires: Date.now() + 7 * 24 * 60 * 60 * 1000,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: "lax", // not sent with forms posted from other sites
    secure: "auto", // HTTPS-only whenever the request came over HTTPS
  },
};

app.set("trust proxy", 1); // Render terminates HTTPS in front of the app

app.use(session(sessionOptions));
app.use(flash());
app.use(passport.initialize());
app.use(passport.session());
passport.use(new LocalStrategy(User.authenticate()));
passport.serializeUser(User.serializeUser());
passport.deserializeUser(User.deserializeUser());

app.use((req, res, next) => {
  res.locals.success = req.flash("success");
  res.locals.error = req.flash("error");
  res.locals.currUser = req.user;
  next();
});

// app.get("/demouser", async (req, res) => {
//   let fakeUser = new User({
//     email: "student@gmail.com",
//     username: "student",
//   });

//   let registeredUser = await User.register(fakeUser, "helloworld");
//   res.send(registeredUser);
// });

app.use("/listings", listingRouter);
app.use("/listings/:id/reviews", reviewRouter);
app.use("/", userRouter);

app.all("*", (req, res, next) => {
  next(new ExpressError(404, "Page Not Found!"));
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  let { statusCode = 500, message = "Something went wrong!" } = err;
  // A malformed id in the URL is simply a page that does not exist.
  if (err.name === "CastError") {
    statusCode = 404;
    message = "Page Not Found!";
  }
  // The layout needs these even if the error happened before they were set.
  res.locals.success ??= [];
  res.locals.error ??= [];
  res.locals.currUser = req.user;
  res.status(statusCode).render("listings/error.ejs", { message });
});

app.listen(port, () => {
  console.log(`Server is running on port ${port}`);
});
