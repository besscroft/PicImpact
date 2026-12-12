import { createRequestHandler } from "react-router";
import * as build from "./build/server/index.js";

const handleRequest = createRequestHandler(build, "production");

export default {
  fetch(request) {
    return handleRequest(request);
  },
};
