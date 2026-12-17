import vinext from "vinext";
import { defineConfig } from "vite";
import { mapBootstrapPlugin } from "./map-bootstrap.mjs";

export default defineConfig({ plugins: [mapBootstrapPlugin(), vinext()] });
