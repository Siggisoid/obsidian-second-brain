// The map next to the talk. Jarvis alone moves it, the user asks him to. Drawn by MapLibre (downloaded by setup_jarvis.py)
// from OpenStreetMap by OpenFreeMap; from above by the Sentinel-2 satellites. All of it is free and needs no account.
import { along } from "./way.js";

const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const ABOVE = { type: "raster", tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg"], tileSize: 256, maxzoom: 14,
  attribution: '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX (Copernicus Sentinel data 2016)' };
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const shape = (line) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line.map(([lat, lon]) => [lon, lat]) } });
const mark = (className, text = "") => Object.assign(document.createElement("div"), { className, textContent: text });

function load() {
  return globalThis.maplibregl || new Promise((done, failed) => {
    document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "/hands/maplibre-gl.css" }));
    document.head.append(Object.assign(document.createElement("script"), { src: "/hands/maplibre-gl.js", onload: () => done(globalThis.maplibregl), onerror: () => failed(new Error("no map")) }));
  });
}

/** room(): what is covered at the edges of the map, as { top, right, bottom, left }. */
export async function createMap(box, room) {
  const { Map, Marker, LngLatBounds } = await load();
  const map = new Map({ container: box, style: STYLE, interactive: false, center: [10.4, 51.2], zoom: 4.5, maxPitch: 70, attributionControl: { compact: false } });
  await new Promise((done, failed) => { map.once("style.load", done); setTimeout(() => failed(new Error("no map")), 12000); });
  const layers = map.getStyle().layers, isLabel = (l) => l.type === "symbol" && JSON.stringify(l.layout?.["text-field"] ?? "").includes("name");
  for (const l of layers) if (isLabel(l)) map.setLayoutProperty(l.id, "text-field", ["coalesce", ["get", "name:de"], ["get", "name:latin"], ["get", "name"]]);
  for (const l of layers) if (/^label_(city|town)/.test(l.id)) map.setLayerZoomRange(l.id, l.minzoom ?? 0, 14); // nobody needs "Berlin" in the middle of a street
  const houses = layers.filter((l) => l.type === "fill-extrusion").map((l) => l.id), high = layers.findIndex((l) => l.id === houses.at(-1));
  const label = layers.find((l, i) => i > high && l.type === "symbol")?.id, street = layers.find((l) => l["source-layer"] === "transportation")?.id;
  map.addSource("above", ABOVE);
  map.addLayer({ id: "above", type: "raster", source: "above", layout: { visibility: "none" } }, street);
  map.addSource("way", { type: "geojson", data: shape([]) });
  const round = { "line-join": "round", "line-cap": "round" };
  map.addLayer({ id: "way-edge", type: "line", source: "way", layout: round, paint: { "line-color": "#0b3f9e", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 5, 18, 17] } }, label);
  map.addLayer({ id: "way", type: "line", source: "way", layout: round, paint: { "line-color": "#3f8cff", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3, 18, 12] } }, label);

  let pins = [], devices = {}, way = null, follows = false, last = null;
  const move = (to, seconds = 2.2) => map.easeTo({ duration: calm.matches ? 0 : seconds * 1000, padding: room(), ...to });
  const fly = (to) => (calm.matches ? map.jumpTo({ padding: room(), ...to }) : map.flyTo({ padding: room(), speed: 1.3, maxDuration: 5000, ...to }));
  function fit(points, more = {}) {
    const all = points.reduce((b, [lat, lon]) => b.extend([lon, lat]), new LngLatBounds()), seen = map.cameraForBounds(all, { padding: spread(), maxZoom: 16.5, pitch: 0, bearing: 0 });
    fly({ ...seen, pitch: 0, bearing: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, ...more });
  }
  const spread = () => Object.fromEntries(Object.entries(room()).map(([side, n]) => [side, n + 40]));
  function clear() {
    pins.forEach((p) => p.remove()); pins = []; way = null; follows = false; last = null;
    map.getSource("way").setData(shape([]));
  }
  const pin = (lat, lon, text) => pins.push(new Marker({ element: mark("pin", text), anchor: "bottom" }).setLngLat([lon, lat]).addTo(map));

  return {
    /** Places with numbers, or one of them close up. */
    places(places) {
      clear();
      places.forEach((p, i) => pin(p.lat, p.lon, places.length > 1 ? String(i + 1) : ""));
      const [one] = places;
      if (places.length > 1) return fit(places.map((p) => [p.lat, p.lon]));
      if (one.extent) return fit([[one.extent[1], one.extent[0]], [one.extent[3], one.extent[2]]]);
      fly({ center: [one.lon, one.lat], zoom: 16.8, pitch: 58, bearing: -20 });
      if (!calm.matches) map.once("moveend", () => { if (!way && pins.length === 1) map.easeTo({ bearing: 25, duration: 16000, easing: (t) => t * (2 - t), padding: room() }); });
    },
    way(next) {
      clear();
      way = next;
      map.getSource("way").setData(shape(way.line));
      pin(...way.line.at(-1), "");
      fit(way.line);
    },
    /** Where the devices are now. from: the one that is on the way. Returns what is left of the way. */
    spots(spots, from) {
      for (const name of Object.keys(devices)) if (!spots[name]) { devices[name].remove(); delete devices[name]; }
      for (const [name, { lat, lon }] of Object.entries(spots)) {
        devices[name] ??= new Marker({ element: mark("dot", name) }).setLngLat([lon, lat]).addTo(map);
        devices[name].setLngLat([lon, lat]);
      }
      const at = spots[from];
      if (!way || !at) return null;
      const state = along(at, way.line);
      if (state.off < 60) {
        map.getSource("way").setData(shape(state.rest));
        const [lat, lon] = state.rest[0];
        if (follows && (!last || last.lat !== lat || last.lon !== lon)) {
          const { top, bottom, left, right } = room();
          move({ center: [lon, lat], zoom: way.how === "car" ? 16.3 : 17.6, pitch: 60, bearing: state.bearing, padding: { left, right, bottom, top: Math.max(top, (box.clientHeight - bottom) * 0.45) } }, last ? 1.2 : 2.5);
        }
        last = { lat, lon };
      }
      return state;
    },
    view(view) {
      if (view === "satellite" || view === "map") {
        const above = view === "satellite";
        map.setLayoutProperty("above", "visibility", above ? "visible" : "none");
        for (const id of houses) map.setLayoutProperty(id, "visibility", above ? "none" : "visible");
        if (above) { follows = false; move({ zoom: Math.min(14, map.getZoom()), pitch: 0, bearing: 0 }); } // closer than this the picture has no more detail
      }
      else if (view === "follow") { follows = true; last = null; }
      else if (view === "whole") { follows = false; if (way) fit(way.line); }
      else move({ closer: { zoom: map.getZoom() + 1.6 }, farther: { zoom: map.getZoom() - 1.6 }, "3d": { zoom: Math.max(16, map.getZoom()), pitch: 62 }, flat: { pitch: 0, bearing: 0 }, turn: { bearing: map.getBearing() + 90 } }[view] || {});
    },
    get follows() { return follows; },
    resize() { map.resize(); },
  };
}
