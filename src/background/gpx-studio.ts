import type { NamedFile } from "../shared/types";

const PERMISSION = { origins: ["https://gpx.studio/*"] };
const LOAD_TIMEOUT = 30_000;

/** Runs inside gpx.studio, so it must not use anything from outside. Hands over the files
 *  as if the user had dropped them on the page. Returns whether they arrived. */
async function dropFiles(files: NamedFile[]): Promise<boolean> {
  // The browser shows an error page of its own when the site cannot be reached.
  if (location.hostname !== "gpx.studio") return false;
  const wait = (time: number) => new Promise((resolve) => setTimeout(resolve, time));
  const start = Date.now();
  // The page accepts files as soon as it stops the browser from opening them itself.
  while (window.dispatchEvent(new DragEvent("dragover", { cancelable: true }))) {
    if (Date.now() > start + 10_000) return false;
    await wait(200);
  }
  // Files dropped while it still restores earlier ones get lost, so wait until it has settled.
  let changed = Date.now();
  const observer = new MutationObserver(() => { changed = Date.now(); });
  observer.observe(document.body, { childList: true, subtree: true });
  const settled = Date.now() + 8000;
  while (Date.now() - changed < 800 && Date.now() < settled) await wait(100);
  observer.disconnect();

  const plain = (text: string) => ["\n", "\t", "\u00a0"].reduce((result, space) => result.replaceAll(space, " "), text).split(" ").filter(Boolean).join(" ");
  const names = files.map((file) => plain(file.name));
  const count = (text: string, name: string) => text.split(name).length - 1;
  // How often each name must appear, as titles can repeat or contain each other.
  const all = names.join("\n");
  const expected = [...new Set(names)].map((name) => ({ name, times: count(all, name) }));
  const shown = () => {
    const text = plain(document.body.innerText);
    return expected.map(({ name }) => count(text, name));
  };
  const before = shown();
  const data = new DataTransfer();
  for (const file of files) data.items.add(new File([file.text], `${file.name}.gpx`, { type: "application/gpx+xml" }));
  const drop = () => window.dispatchEvent(new DragEvent("drop", { dataTransfer: data, cancelable: true }));
  drop();
  let retry = Date.now() + 6000;
  while (true) {
    const now = shown();
    if (expected.every(({ times }, index) => now[index] - before[index] >= times)) return true;
    if (Date.now() > start + 25_000) return false;
    // Only when nothing at all arrived, as the files would appear twice otherwise.
    if (Date.now() > retry && now.every((times, index) => times <= before[index])) {
      drop();
      retry = Infinity;
    }
    await wait(200);
  }
}

async function hasPermission(): Promise<boolean> {
  try {
    // Asks only the first time. Must come first, as it needs the click of the user.
    return await chrome.permissions.request(PERMISSION);
  } catch {
    // Firefox does not count a click on a web page, but the user can allow the site in the add-on settings.
    return chrome.permissions.contains(PERMISSION);
  }
}

function loaded(tabId: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    };
    const onUpdated = (id: number, change: { status?: string }) => {
      if (id !== tabId || change.status !== "complete") return;
      stop();
      resolve();
    };
    const onRemoved = (id: number) => {
      if (id !== tabId) return;
      stop();
      reject(new Error("gpx.studio was closed"));
    };
    const timer = setTimeout(() => {
      stop();
      reject(new Error("gpx.studio did not load"));
    }, LOAD_TIMEOUT);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

/** Open gpx.studio in a new tab and hand over the files. */
export async function openInGpxStudio(files: NamedFile[], language: string): Promise<void> {
  if (!await hasPermission()) throw new Error("gpx.studio permission missing");
  const { id } = await chrome.tabs.create({ url: `https://gpx.studio/${language === "en" ? "" : `${language}/`}app` });
  if (id === undefined) throw new Error("gpx.studio could not be opened");
  await loaded(id);
  const [result] = await chrome.scripting.executeScript({ target: { tabId: id }, world: "MAIN", func: dropFiles, args: [files] });
  if (!result?.result) throw new Error("gpx.studio did not accept the files");
}
