// Fills an EMPTY database with the sample listings.
// Usage: node init/index.js <username of an account you have signed up>
// Reads ATLASDB_URL and MAP_TOKEN from .env. Never deletes anything.
require("dotenv").config();
const mongoose = require("mongoose");
const mbxGeocoding = require("@mapbox/mapbox-sdk/services/geocoding");
const { data } = require("./data.js");
const Listing = require("../models/listing.js");
const User = require("../models/user.js");

const dbUrl = process.env.ATLASDB_URL || "mongodb://127.0.0.1:27017/comfortcove";

async function seed(username) {
  if (!username) throw new Error("Usage: node init/index.js <username>");
  const geocoder = mbxGeocoding({ accessToken: process.env.MAP_TOKEN });
  await mongoose.connect(dbUrl);

  const owner = await User.findOne({ username });
  if (!owner) throw new Error(`No user "${username}". Sign up on the site first.`);
  if (await Listing.exists({})) {
    throw new Error("The database already has listings; nothing was changed.");
  }

  const listings = [];
  for (const item of data) {
    const response = await geocoder
      .forwardGeocode({ query: `${item.location}, ${item.country}`, limit: 1 })
      .send();
    const geometry = response.body.features[0]?.geometry;
    if (!geometry) throw new Error(`Could not geocode "${item.location}"`);
    listings.push({ ...item, owner: owner._id, geometry });
  }
  await Listing.insertMany(listings);
  console.log(`Added ${listings.length} listings owned by ${username}.`);
}

seed(process.argv[2])
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
