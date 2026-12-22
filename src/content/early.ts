import { isSnowReport } from "../shared/snow-report";
import { applyLayout } from "./layout";

// Manifest CSS is already available here, before the body is parsed.
applyLayout();
// Hide the search page before it paints when the snow report replaces it.
if (isSnowReport(new URL(location.href))) document.documentElement.classList.add("hikr-ext-snow-view");
