import { writePrebakedNetworkFromGeoJSON } from "../services/roadNetworkService.js";

const t0 = Date.now();
const info = writePrebakedNetworkFromGeoJSON();
console.log(
  `Prebaked road network (${info.nodes} nodes, ${info.edges} edges) in ${Date.now() - t0} ms -> ${info.outputPath}`,
);
