// The page stays usable without a map: no token, no coordinates, or Mapbox down.
if (window.mapboxgl && mapToken && listing.geometry?.coordinates?.length) {
  mapboxgl.accessToken = mapToken;
  const map = new mapboxgl.Map({
    container: "map",
    style: "mapbox://styles/mapbox/streets-v12",
    center: listing.geometry.coordinates,
    zoom: 9,
  });

  // Built as DOM nodes so the listing title is shown as text, not parsed as HTML.
  const popup = document.createElement("div");
  popup.appendChild(document.createElement("h4")).textContent = listing.title;
  popup.appendChild(document.createElement("p")).textContent =
    "Exact Location will be provided after booking";

  new mapboxgl.Marker({ color: "red" })
    .setLngLat(listing.geometry.coordinates)
    .setPopup(new mapboxgl.Popup({ offset: 25 }).setDOMContent(popup))
    .addTo(map);
}
