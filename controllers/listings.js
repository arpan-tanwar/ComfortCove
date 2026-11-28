const Listing = require("../models/listing");
const mbxGeocoding = require("@mapbox/mapbox-sdk/services/geocoding");

// A missing or revoked Mapbox token must not stop the rest of the site.
let geocodingClient;
try {
  geocodingClient = mbxGeocoding({ accessToken: process.env.MAP_TOKEN });
} catch (err) {
  console.warn("Geocoding disabled, check MAP_TOKEN:", err.message);
}

// Returns null when the place is unknown or the map service is unavailable.
const geocode = async (location) => {
  if (!geocodingClient) return null;
  try {
    const response = await geocodingClient
      .forwardGeocode({ query: location, limit: 1 })
      .send();
    return response.body.features[0]?.geometry ?? null;
  } catch (err) {
    console.error("Geocoding failed:", err.message);
    return null;
  }
};

const GEOCODE_ERROR =
  "Could not find that location on the map. Check it, or try again later.";

module.exports.index = async (req, res) => {
  const allListings = await Listing.find();
  res.render("listings/index.ejs", { allListings });
};

module.exports.renderNewForm = (req, res) => {
  res.render("listings/new.ejs");
};

module.exports.showListing = async (req, res) => {
  let { id } = req.params;
  const listing = await Listing.findById(id)
    // Only usernames: user documents also hold email addresses.
    .populate({
      path: "reviews",
      populate: { path: "author", select: "username" },
    })
    .populate("owner", "username");
  if (!listing) {
    req.flash("error", "Listing does not exist!");
    return res.redirect("/listings");
  }
  res.render("listings/show.ejs", { listing });
};

module.exports.createListing = async (req, res, next) => {
  if (!req.file) {
    req.flash("error", "Please choose an image for your listing.");
    return res.redirect("/listings/new");
  }
  const geometry = await geocode(req.body.listing.location);
  if (!geometry) {
    req.flash("error", GEOCODE_ERROR);
    return res.redirect("/listings/new");
  }

  let url = req.file.path;
  let filename = req.file.filename;
  const newListing = new Listing(req.body.listing);
  newListing.owner = req.user._id;
  newListing.image = { url, filename };
  newListing.geometry = geometry;
  await newListing.save();
  req.flash("success", "New Listing Created!");
  res.redirect("/listings");
};

module.exports.renderEditForm = async (req, res) => {
  let { id } = req.params;
  const listing = await Listing.findById(id);
  if (!listing) {
    req.flash("error", "Listing does not exist!");
    return res.redirect("/listings");
  }
  let originalImageUrl = listing.image?.url || "";
  originalImageUrl = originalImageUrl.replace("/upload", "/upload/w_250");
  res.render("listings/edit.ejs", { listing, originalImageUrl });
};

module.exports.updateListing = async (req, res) => {
  let { id } = req.params;
  const geometry = await geocode(req.body.listing.location);
  if (!geometry) {
    req.flash("error", GEOCODE_ERROR);
    return res.redirect(`/listings/${id}/edit`);
  }

  // The image only changes through a file upload, never through a text field.
  const { image, ...changes } = req.body.listing;
  let listing = await Listing.findById(id);
  listing.set(changes);
  listing.geometry = geometry;
  if (req.file) {
    listing.image = { url: req.file.path, filename: req.file.filename };
  }
  await listing.save();
  req.flash("success", "Listing Updated!");
  res.redirect(`/listings/${id}`);
};

module.exports.destroyListing = async (req, res) => {
  let { id } = req.params;
  let deletedListing = await Listing.findByIdAndDelete(id);
  console.log(deletedListing);
  req.flash("success", "Listing Deleted!");
  res.redirect("/listings");
};
