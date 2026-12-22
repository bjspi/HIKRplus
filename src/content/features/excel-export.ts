import { displayedRoutes } from "./routes";
import { sendMessage } from "../../shared/messages";
import type { HikrFeature } from "../feature-types";
import { loadTours } from "../tour-data";
import { currentTourUrls } from "../../shared/url";

export const excelExportFeature: HikrFeature = {
  id: "excelExport",
  title: "Excel Export",
  matchesPage: (context) => context.tourUrls.length > 0,
  run(context) {
    document.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-hikr-action="excel"]');
      if (!button || button.disabled) return;
      button.disabled = true;
      void (async () => {
        try {
          context.log("Excel wird erstellt...");
          const { tours, waypoints } = await loadTours(currentTourUrls(), true);
          if (!tours.length) { context.log("Keine Touren zum Exportieren"); return; }
          await sendMessage({ type: "EXPORT_EXCEL", request: { tours, waypoints, routes: displayedRoutes() } });
          context.log(`Excel exportiert (${tours.length} Touren) → Downloads-Ordner`);
        } catch (error) {
          context.log(`Excel Fehler: ${String(error)}`);
        } finally {
          button.disabled = false;
        }
      })();
    });
  }
};
