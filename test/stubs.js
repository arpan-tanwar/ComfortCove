// Test-only preload (`node -r ./test/stubs.js app.js`): offline stand-ins for
// Cloudinary uploads and Mapbox geocoding. The app itself has no test switches.
const { Writable } = require("stream");
const cloudinary = require("cloudinary").v2;

cloudinary.uploader.upload_stream = (options, callback) => {
  const sink = new Writable({ write: (chunk, encoding, done) => done() });
  sink.on("finish", () => {
    console.log("STUB_UPLOAD");
    callback(undefined, {
      secure_url: "https://example.invalid/upload/test.jpg",
      public_id: "comfortcove_test/test",
      bytes: 1,
    });
  });
  return sink;
};

const geocoding = require.resolve("@mapbox/mapbox-sdk/services/geocoding");
require.cache[geocoding] = {
  id: geocoding,
  filename: geocoding,
  loaded: true,
  exports: () => ({
    forwardGeocode: ({ query }) => ({
      send: async () => {
        if (query === "geocoder-down") throw new Error("Not Authorized");
        const geometry = { type: "Point", coordinates: [77, 28] };
        return { body: { features: query === "nowhere" ? [] : [{ geometry }] } };
      },
    }),
  }),
};
