// @ts-check
import * as maplibregl from "./maplibre-gl.mjs";

/**
 * @typedef {InstanceType<typeof maplibregl.Map>} MapLibreMap
 * @typedef {InstanceType<typeof maplibregl.LngLatBounds>} MapLibreBounds
 * @typedef {import("geojson").GeoJSON} GeoJSONData
 * @typedef {import("geojson").Position} RouteCoordinate
 */

const lineColors = {
    inactive: "rgb(180 160 229 / 0.5)",
    active: "rgb(101 62 203)",
};
const lineWidths = {
    inactive: 2,
    active: 5,
};
const pointColors = {
    inactive: lineColors.inactive,
    active: lineColors.active,
};
const pointRadii = {
    inactive: 5,
    active: 8,
};
const routeMarkerIds = {
    /** @param {string} id */
    source: (id) => `${id}-route-markers`,
    /** @param {string} id */
    originSource: (id) => `${id}-origin-marker-source`,
    /** @param {string} id */
    origin: (id) => `${id}-origin-marker`,
    /** @param {string} id */
    destination: (id) => `${id}-destination-marker`,
    /** @param {string} id */
    direction: (id) => `${id}-direction-marker`,
};

const markerImages = {
    destination: "nitrox-destination-diamond",
    direction: "nitrox-direction-triangle",
};

/** @param {MapLibreMap} map */
function addMarkerImages(map) {
    const size = 32;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (context == null) {
        return;
    }

    context.fillStyle = "#dc2626";
    context.strokeStyle = "#ffffff";
    context.lineWidth = 3;
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(size / 2, 2);
    context.lineTo(size - 2, size / 2);
    context.lineTo(size / 2, size - 2);
    context.lineTo(2, size / 2);
    context.closePath();
    context.fill();
    context.stroke();
    map.addImage(markerImages.destination, context.getImageData(0, 0, size, size));

    context.clearRect(0, 0, size, size);
    context.fillStyle = "#7c3aed";
    context.strokeStyle = "#ffffff";
    context.beginPath();
    context.moveTo(size / 2, 2);
    context.lineTo(size - 3, size - 3);
    context.lineTo(size / 2, size - 9);
    context.lineTo(3, size - 3);
    context.closePath();
    context.fill();
    context.stroke();
    map.addImage(markerImages.direction, context.getImageData(0, 0, size, size));
}

/**
 * @param {TransportationItem} transportation
 * @returns {RouteCoordinate[]}
 */
function getRouteCoordinates(transportation) {
    if (transportation.track != null) {
        const geoJson = transportation.track;
        const geometry = geoJson.type === "Feature" ? geoJson.geometry : geoJson;
        if (geometry.type === "LineString" && geometry.coordinates.length > 1) {
            return geometry.coordinates;
        }
    }

    return [
        [transportation.lon1, transportation.lat1],
        [transportation.lon2, transportation.lat2],
    ];
}

/**
 * Returns the midpoint coordinate and heading along a route.
 * @param {RouteCoordinate[]} coordinates
 * @returns {{ coordinates: RouteCoordinate, bearing: number }}
 */
function getRouteMidpoint(coordinates) {
    /** @param {number} degrees */
    const toRadians = (degrees) => (degrees * Math.PI) / 180;
    /** @type {number[]} */
    const segmentLengths = [];
    let totalLength = 0;

    for (let i = 1; i < coordinates.length; i++) {
        const [lon1, lat1] = coordinates[i - 1];
        const [lon2, lat2] = coordinates[i];
        const dLat = toRadians(lat2 - lat1);
        const dLon = toRadians(lon2 - lon1);
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
        const length = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        segmentLengths.push(length);
        totalLength += length;
    }

    let remaining = totalLength / 2;
    for (let i = 0; i < segmentLengths.length; i++) {
        const length = segmentLengths[i];
        if (remaining <= length || i === segmentLengths.length - 1) {
            const [lon1, lat1] = coordinates[i];
            const [lon2, lat2] = coordinates[i + 1];
            const fraction = length === 0 ? 0 : remaining / length;
            const dLon = toRadians(lon2 - lon1);
            const y = Math.sin(dLon) * Math.cos(toRadians(lat2));
            const x = Math.cos(toRadians(lat1)) * Math.sin(toRadians(lat2)) - Math.sin(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.cos(dLon);
            const bearing = (Math.atan2(y, x) * 180) / Math.PI;
            return {
                coordinates: [lon1 + (lon2 - lon1) * fraction, lat1 + (lat2 - lat1) * fraction],
                bearing: (bearing + 360) % 360,
            };
        }
        remaining -= length;
    }

    return { coordinates: coordinates[0], bearing: 0 };
}

/**
 * @param {Element} root
 * @param {string} id
 */
function getTimelineItem(root, id) {
    return root.querySelector(`div.timeline-item[data-l-id="${id}"]`);
}

/** @param {Element} root */
function getTimelineItems(root) {
    return root.querySelectorAll("div.timeline-item");
}

/**
 * @typedef {Object} TransportationItem
 * @property {string} id
 * @property {number} lat1
 * @property {number} lat2
 * @property {number} lon1
 * @property {number} lon2
 * @property {GeoJSONData | null} track
 */
/**
 * @typedef {Object} VisitItem
 * @property {string} id
 * @property {number} lat
 * @property {number} lon
 */
/**
 * @typedef {Object} AccommodationsItem
 * @property {string} id
 * @property {number} lat
 * @property {number} lon
 */

/** @param {Element} root */
function rebuildNitroxData(root) {
    /**
     * @type { TransportationItem[] }
     */
    const transportations = [];
    /**
     * @type { VisitItem []}
     */
    const visits = [];
    /**
     * @type { AccommodationsItem []}
     */
    const accommodations = [];

    const ts = root.querySelectorAll("div.timeline-item[data-l-type='transportation']");
    for (const t of ts) {
        const id = t.getAttribute("data-l-id");
        if (id == null) {
            continue;
        }

        const loc = t.querySelector(".location-info");
        if (loc == null) {
            continue;
        }
        const attrLat1 = loc.getAttribute("data-l-origin-lat");
        const attrLat2 = loc.getAttribute("data-l-dest-lat");
        const attrLon1 = loc.getAttribute("data-l-origin-lon");
        const attrLon2 = loc.getAttribute("data-l-dest-lon");
        if (attrLat1 == null || attrLat2 == null || attrLon1 == null || attrLon2 == null) {
            continue;
        }

        const lat1 = parseFloat(attrLat1);
        const lat2 = parseFloat(attrLat2);
        const lon1 = parseFloat(attrLon1);
        const lon2 = parseFloat(attrLon2);

        const trackData = t.querySelector(".track-data");
        let track = null;
        if (trackData != null) {
            try {
                const geoJson = trackData.getAttribute("data-track");
                if (geoJson != null) {
                    track = JSON.parse(geoJson);
                }
            } catch (e) {}
        }

        transportations.push({
            id,
            lat1,
            lat2,
            lon1,
            lon2,
            track,
        });
    }
    const vs = root.querySelectorAll("div.timeline-item[data-l-type='visit']");
    for (const v of vs) {
        const id = v.getAttribute("data-l-id");
        if (id == null) {
            continue;
        }
        const loc = v.querySelector(".location-info");
        if (loc == null) {
            continue;
        }

        const attrLat = loc.getAttribute("data-l-lat");
        const attrLon = loc.getAttribute("data-l-lon");
        if (attrLat == null || attrLon == null) {
            continue;
        }

        const lat = parseFloat(attrLat);
        const lon = parseFloat(attrLon);

        visits.push({ id, lat, lon });
    }

    const accs = root.querySelectorAll("div.timeline-item[data-l-type='accommodations']");
    for (const a of accs) {
        const id = a.getAttribute("data-l-id");
        if (id == null) {
            continue;
        }
        const loc = a.querySelector(".location-info");
        if (loc == null) {
            continue;
        }

        const attrLat = loc.getAttribute("data-l-lat");
        const attrLon = loc.getAttribute("data-l-lon");
        if (attrLat == null || attrLon == null) {
            continue;
        }

        const lat = parseFloat(attrLat);
        const lon = parseFloat(attrLon);

        accommodations.push({ id, lat, lon });
    }

    return {
        transportations,
        visits,
        accommodations,
    };
}

class NitroxController {
    /**
     * @param {Element} root
     * @param {HTMLElement} mapElement
     * @param {TransportationItem[]} transportations
     * @param {VisitItem[]} visits
     * @param {AccommodationsItem[]} accommodations
     */
    constructor(root, mapElement, transportations, visits, accommodations) {
        this.root = root;
        this.transportations = transportations;
        this.visits = visits;
        this.accommodations = accommodations;

        /**
         * @type {Record<string, MapLibreBounds>}
         */
        this.bounds = {};

        /** @type {MapLibreMap} */
        this.map = new maplibregl.Map({
            container: mapElement,
            style: "https://tile.openstreetmap.jp/styles/osm-bright-ja/style.json",
            center: [139.781111, 35.553333],
            zoom: 10,
            maplibreLogo: true,
        });

        this.map.on("load", () => {
            addMarkerImages(this.map);

            for (const t of transportations) {
                if (t.track != null) {
                    this.addGeoJson(t.id, t.track);
                } else {
                    this.addLine(t.id, t.lat1, t.lon1, t.lat2, t.lon2);
                }
                this.addRouteMarkers(t);
            }
            for (const v of visits) {
                this.addPoint(v.id, v.lat, v.lon);
            }
            for (const a of accommodations) {
                this.addPoint(a.id, a.lat, a.lon);
            }

            const observer = new IntersectionObserver(
                (entries) => {
                    for (const e of entries) {
                        if (e.isIntersecting) {
                            this.activateTimelineItem(e.target);
                        }
                    }
                },
                {
                    rootMargin: "-45% 0px -45% 0px",
                },
            );

            const items = getTimelineItems(this.root);
            for (const i of items) {
                observer.observe(i);
                i.addEventListener("click", () => {
                    i.scrollIntoView({ behavior: "smooth", block: "center" });
                    this.activateTimelineItem(i);
                });
            }
        });
    }

    /**
     * @param {Element | null} element
     */
    activateTimelineItem(element) {
        const items = getTimelineItems(this.root);

        for (const i of items) {
            i.classList.remove("active");

            const type = i.getAttribute("data-l-type");
            const id = i.getAttribute("data-l-id");
            if (type == null || id == null) {
                continue;
            }
            if (type === "transportation") {
                this.inactivateLine(id);
            } else if (type === "visit") {
                this.inactivatePoint(id);
            } else if (type === "accommodations") {
                this.inactivatePoint(id);
            }
        }

        if (element != null) {
            element.classList.add("active");

            const type = element.getAttribute("data-l-type");
            const id = element.getAttribute("data-l-id");
            if (type != null && id != null) {
                if (type === "transportation") {
                    this.activateLine(id);
                } else if (type === "visit") {
                    this.activatePoint(id);
                } else if (type === "accommodations") {
                    this.activatePoint(id);
                }
            }
        }
    }

    /**
     * @param {string} id
     */
    activateTimelineItemById(id) {
        const item = getTimelineItem(this.root, id);

        this.activateTimelineItem(item);
    }

    /**
     * @param {string} id
     * @param {number} lat1
     * @param {number} lon1
     * @param {number} lat2
     * @param {number} lon2
     */
    addLine(id, lat1, lon1, lat2, lon2) {
        this.map.addSource(id, {
            type: "geojson",
            data: {
                type: "Feature",
                properties: {},
                geometry: {
                    type: "LineString",
                    coordinates: [
                        [lon1, lat1],
                        [lon2, lat2],
                    ],
                },
            },
        });

        // @ts-ignore
        this.bounds[id] = new maplibregl.LngLatBounds(
            [Math.min(lon1, lon2), Math.min(lat1, lat2)],
            [Math.max(lon1, lon2), Math.max(lat1, lat2)],
        );

        this.map.addLayer({
            id,
            type: "line",
            source: id,
            layout: {
                "line-join": "round",
                "line-cap": "round",
            },
            paint: {
                "line-color": lineColors.inactive,
                "line-width": lineWidths.inactive,
            },
        });
    }

    /**
     * @param {TransportationItem} transportation
     */
    addRouteMarkers(transportation) {
        const { id, lat1, lat2, lon1, lon2 } = transportation;
        const markerIds = routeMarkerIds;
        const midpoint = getRouteMidpoint(getRouteCoordinates(transportation));
        const sourceId = markerIds.source(id);
        const originSourceId = markerIds.originSource(id);

        this.map.addSource(originSourceId, {
            type: "geojson",
            data: {
                type: "Feature",
                properties: {},
                geometry: { type: "Point", coordinates: [lon1, lat1] },
            },
        });

        this.map.addSource(sourceId, {
            type: "geojson",
            data: {
                type: "FeatureCollection",
                features: [
                    {
                        type: "Feature",
                        properties: { kind: "destination" },
                        geometry: { type: "Point", coordinates: [lon2, lat2] },
                    },
                    {
                        type: "Feature",
                        properties: { kind: "direction", bearing: midpoint.bearing },
                        geometry: { type: "Point", coordinates: midpoint.coordinates },
                    },
                ],
            },
        });

        this.map.addLayer({
            id: markerIds.origin(id),
            type: "circle",
            source: originSourceId,
            layout: {
                visibility: "none",
            },
            paint: {
                "circle-color": "#16a34a",
                "circle-radius": 7,
                "circle-stroke-color": "#ffffff",
                "circle-stroke-width": 2,
            },
        });

        this.map.addLayer({
            id: markerIds.destination(id),
            type: "symbol",
            source: sourceId,
            filter: ["==", ["get", "kind"], "destination"],
            layout: {
                visibility: "none",
                "icon-image": markerImages.destination,
                "icon-size": 0.8,
                "icon-allow-overlap": true,
                "icon-ignore-placement": true,
            },
        });

        this.map.addLayer({
            id: markerIds.direction(id),
            type: "symbol",
            source: sourceId,
            filter: ["==", ["get", "kind"], "direction"],
            layout: {
                visibility: "none",
                "icon-image": markerImages.direction,
                "icon-size": 0.7,
                "icon-rotate": ["get", "bearing"],
                "icon-rotation-alignment": "map",
                "icon-allow-overlap": true,
                "icon-ignore-placement": true,
            },
        });
    }

    /**
     * @param {string} id
     * @param {GeoJSONData} geoJson
     */
    addGeoJson(id, geoJson) {
        this.map.addSource(id, {
            type: "geojson",
            data: geoJson,
        });

        const bb = new maplibregl.LngLatBounds();
        const geometry = geoJson.type === "Feature" ? geoJson.geometry : geoJson;
        if (geometry.type === "LineString") {
            for (const coord of geometry.coordinates) {
                bb.extend(coord);
            }
        }
        this.bounds[id] = bb;

        this.map.addLayer({
            id,
            type: "line",
            source: id,
            layout: {
                "line-join": "round",
                "line-cap": "round",
            },
            paint: {
                "line-color": lineColors.inactive,
                "line-width": lineWidths.inactive,
            },
        });
    }

    /**
     * @param {string} id
     * @param {number} lat
     * @param {number} lon
     */
    addPoint(id, lat, lon) {
        this.map.addSource(id, {
            type: "geojson",
            data: {
                type: "Feature",
                properties: {},
                geometry: {
                    type: "Point",
                    coordinates: [lon, lat],
                },
            },
        });

        this.map.addLayer({
            id,
            type: "circle",
            source: id,
            paint: {
                "circle-color": pointColors.inactive,
                "circle-radius": pointRadii.inactive,
            },
        });
    }

    /**
     * @param {string} id
     */
    activateLine(id) {
        this.map.setPaintProperty(id, "line-color", lineColors.active);
        this.map.setPaintProperty(id, "line-width", lineWidths.active);

        this.map.moveLayer(id);
        this.map.setLayoutProperty(routeMarkerIds.origin(id), "visibility", "visible");
        this.map.setLayoutProperty(routeMarkerIds.destination(id), "visibility", "visible");
        this.map.setLayoutProperty(routeMarkerIds.direction(id), "visibility", "visible");
        this.map.moveLayer(routeMarkerIds.origin(id));
        this.map.moveLayer(routeMarkerIds.destination(id));
        this.map.moveLayer(routeMarkerIds.direction(id));

        const t = this.getTransportationById(id);
        if (t != null) {
            this.map.fitBounds(this.bounds[id], {
                padding: { bottom: 40, top: 40, left: 30, right: 30 },
                speed: 2,
            });
        }
    }
    /**
     * @param {string} id
     */
    inactivateLine(id) {
        this.map.setPaintProperty(id, "line-color", lineColors.inactive);
        this.map.setPaintProperty(id, "line-width", lineWidths.inactive);
        this.map.setLayoutProperty(routeMarkerIds.origin(id), "visibility", "none");
        this.map.setLayoutProperty(routeMarkerIds.destination(id), "visibility", "none");
        this.map.setLayoutProperty(routeMarkerIds.direction(id), "visibility", "none");
    }

    /**
     * @param {string} id
     */
    activatePoint(id) {
        this.map.setPaintProperty(id, "circle-color", pointColors.active);
        this.map.setPaintProperty(id, "circle-radius", pointRadii.active);

        this.map.moveLayer(id);

        const v = this.getVisitById(id);
        if (v != null) {
            this.map.flyTo({
                center: [v.lon, v.lat],
                zoom: 13,
            });
        } else {
            const a = this.getAccommodationsById(id);
            if (a != null) {
                this.map.flyTo({
                    center: [a.lon, a.lat],
                    zoom: 13,
                });
            }
        }
    }
    /**
     * @param {string} id
     */
    inactivatePoint(id) {
        this.map.setPaintProperty(id, "circle-color", pointColors.inactive);
        this.map.setPaintProperty(id, "circle-radius", pointRadii.inactive);
    }

    /**
     *
     * @param {string} id
     * @returns
     */
    getTransportationById(id) {
        return this.transportations.find((t) => t.id === id);
    }
    /**
     *
     * @param {string} id
     * @returns
     */
    getVisitById(id) {
        return this.visits.find((v) => v.id === id);
    }
    /**
     *
     * @param {string} id
     * @returns
     */
    getAccommodationsById(id) {
        return this.accommodations.find((a) => a.id === id);
    }

}

/**
 *
 * @param {HTMLElement | null} mapElement
 */
export function initMap(mapElement) {
    if (mapElement == null) {
        return;
    }

    const root = mapElement.closest(".nitrox");
    if (root == null) {
        return;
    }

    const { transportations, visits, accommodations } = rebuildNitroxData(root);
    new NitroxController(root, mapElement, transportations, visits, accommodations);
}
