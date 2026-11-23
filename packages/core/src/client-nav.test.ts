import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { CLIENT_NAV_SCRIPT } from "./client-nav";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function htmlResponse(path: string, title: string, content: string): Response {
  return {
    ok: true,
    url: new URL(path, window.location.href).href,
    headers: { get: () => "text/html; charset=utf-8" },
    text: async () => `<!doctype html><html><head><title>${title}</title></head><body><div id="root">${content}</div></body></html>`,
  } as Response;
}

async function flushNavigation(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

let requests = new Map<string, ReturnType<typeof deferred<Response>>>();
let originalFetch: typeof window.fetch;

beforeAll(() => {
  GlobalRegistrator.register();
  originalFetch = window.fetch;
  window.fetch = ((input: RequestInfo | URL) => {
    const path = new URL(String(input), window.location.href).pathname;
    const request = requests.get(path);
    if (!request) return Promise.reject(new Error(`Unexpected navigation request: ${path}`));
    return request.promise;
  }) as typeof window.fetch;
  window.eval(CLIENT_NAV_SCRIPT);
});

afterAll(() => {
  window.fetch = originalFetch;
  GlobalRegistrator.unregister();
});

beforeEach(() => {
  document.body.innerHTML = "";
  document.body.innerHTML = '<nav id="links"></nav><div id="root">initial page</div>';
  document.head.innerHTML = "";
  window.history.replaceState({}, "", "/");
  requests = new Map();
});

function addNavigationLinks(paths: string[]): void {
  const nav = document.getElementById("links");
  for (const path of paths) {
    const anchor = document.createElement("a");
    anchor.href = path;
    anchor.textContent = path;
    nav?.append(anchor);
  }
}

function clickNavigationLink(path: string): void {
  const anchor = document.querySelector<HTMLAnchorElement>(`a[href="${path}"]`);
  if (!anchor) throw new Error(`Missing navigation link: ${path}`);
  anchor.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
}

describe("client navigation generation guard (#162)", () => {
  test("a slower earlier navigation cannot replace the latest page or its history entry", async () => {
    const pageA = deferred<Response>();
    const pageB = deferred<Response>();
    requests.set("/race-a", pageA);
    requests.set("/race-b", pageB);
    addNavigationLinks(["/race-a", "/race-b"]);

    clickNavigationLink("/race-a");
    clickNavigationLink("/race-b");

    pageB.resolve(htmlResponse("/race-b", "Page B", "page B content"));
    await flushNavigation();

    expect(document.getElementById("root")?.innerHTML).toBe("page B content");
    expect(window.location.pathname).toBe("/race-b");
    expect(window.history.state).toEqual({ xNav: true });
    expect(document.title).toBe("Page B");

    pageA.resolve(htmlResponse("/race-a", "Page A", "page A content"));
    await flushNavigation();

    expect(document.getElementById("root")?.innerHTML).toBe("page B content");
    expect(window.location.pathname).toBe("/race-b");
    expect(window.history.state).toEqual({ xNav: true });
    expect(document.title).toBe("Page B");
  });

  test("a stale completion cannot clear the loading state of a newer pending navigation", async () => {
    const pageA = deferred<Response>();
    const pageB = deferred<Response>();
    requests.set("/loading-a", pageA);
    requests.set("/loading-b", pageB);
    addNavigationLinks(["/loading-a", "/loading-b"]);

    clickNavigationLink("/loading-a");
    clickNavigationLink("/loading-b");

    pageA.resolve(htmlResponse("/loading-a", "Page A", "page A content"));
    await flushNavigation();

    expect(document.documentElement.classList.contains("x-nav-loading")).toBe(true);
    expect(document.getElementById("root")?.innerHTML).toBe("initial page");

    pageB.resolve(htmlResponse("/loading-b", "Page B", "page B content"));
    await flushNavigation();

    expect(document.documentElement.classList.contains("x-nav-loading")).toBe(false);
    expect(document.getElementById("root")?.innerHTML).toBe("page B content");
    expect(window.location.pathname).toBe("/loading-b");
  });

  test("a stale failed request cannot trigger a fallback navigation to its URL", async () => {
    const pageA = deferred<Response>();
    const pageB = deferred<Response>();
    requests.set("/failure-a", pageA);
    requests.set("/failure-b", pageB);
    addNavigationLinks(["/failure-a", "/failure-b"]);

    clickNavigationLink("/failure-a");
    clickNavigationLink("/failure-b");

    pageB.resolve(htmlResponse("/failure-b", "Page B", "page B content"));
    await flushNavigation();

    pageA.reject(new Error("late request failure"));
    await flushNavigation();

    expect(document.getElementById("root")?.innerHTML).toBe("page B content");
    expect(window.location.pathname).toBe("/failure-b");
    expect(document.title).toBe("Page B");
  });
});
