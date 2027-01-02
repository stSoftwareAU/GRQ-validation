// Exercise the shipped controller, parsers, calculations and control handlers.
import {
  assert,
  assertAlmostEquals,
  assertEquals,
  assertStringIncludes,
} from "@std/assert";
import { stub } from "@std/testing/mock";
import "../docs/projection.js";
import "../docs/volume_recommend.js";
import "../docs/market_index.js";
import "../docs/trend_series.js";
import "../docs/trend_predictions.js";
import "../docs/index_overlay.js";
import "../docs/trend_settings.js";
import "../docs/star_filter_settings.js";
import "../docs/trend.js";

class Element extends EventTarget {
  id = "";
  style = { display: "none" };
  textContent = "";
  value = "";
  checked = false;
  children: Element[] = [];
  classList = { contains: () => false };
  append(...children: Element[]) {
    this.children.push(...children);
  }
  replaceChildren() {
    this.children = [];
  }
  setAttribute() {}
}

interface Dataset {
  label: string;
  data: { x: Date; y: number }[];
}

class Chart {
  data: { datasets: Dataset[] };
  constructor(_canvas: Element, config: { data: { datasets: Dataset[] } }) {
    this.data = config.data;
  }
  update() {}
  destroy() {}
}

interface View {
  today: Date;
  chart: Chart | null;
  init(): Promise<void>;
}

const g = globalThis as unknown as {
  document?: { getElementById(id: string): Element | null };
  Chart?: unknown;
  localStorage?: unknown;
  GRQTrendView: new () => View;
};

// Distinct dates give Actual 10/30% and Target 20/40%, before dividends.
const dates = ["2024-10-15", "2024-10-16", "2024-10-17"];
function fileResponse(url: string, scoreDates = dates.slice(0, 2)): Response {
  if (url === "scores/index.json") {
    return Response.json({
      scores: scoreDates.map((date) => ({ date, file: `${date}.tsv` })),
    });
  }
  if (url === "market-indices.json") {
    return Response.json({
      sp500: { "2024-10-15": 100, "2025-01-13": 120 },
    });
  }
  const i = scoreDates.findIndex((date) => url.includes(date));
  assert(i >= 0, `Unexpected file: ${url}`);
  if (url.endsWith(".tsv")) {
    return new Response(
      `Stock\tScore\tTarget\nNYSE:AAA\t0.9\t${120 + i * 20}\n`,
    );
  }
  if (url.endsWith("-dividends.csv")) {
    return new Response(
      "exDividendDate,ticker,amount\n2024-11-01,NYSE:AAA,2\n",
    );
  }
  if (url.endsWith("-analysis.csv")) {
    return new Response("Stock,MS,Tips Stars\nNYSE:AAA,4,8\n");
  }
  return new Response(
    "date,ticker,high,low,open,close,split_coefficient\n" +
      `${scoreDates[i]},NYSE:AAA,100,100,100,100,1\n` +
      `2025-01-10,NYSE:AAA,${110 + i * 20},${110 + i * 20},100,100,1\n`,
  );
}

async function withView(
  respond: (url: string, attempt: number) => Response | Promise<Response>,
  check: (view: View, elements: Record<string, Element>) => Promise<void>,
) {
  const elements = Object.fromEntries(
    [
      "trendLoading",
      "trendError",
      "trendEmpty",
      "trendChartCard",
      "trendChart",
      "groupingSelect",
      "overlayControls",
      "starFilterSelect",
    ].map((id) => [id, new Element()]),
  );
  elements.trendLoading.style.display = "";
  const saved = ["document", "Chart", "localStorage"].map((key) =>
    Object.getOwnPropertyDescriptor(globalThis, key)
  );
  const createdElements: Element[] = [];
  Object.defineProperty(g, "document", {
    configurable: true,
    value: {
      getElementById: (id: string) =>
        elements[id] ?? createdElements.find((element) => element.id === id) ??
          null,
      createElement: () => {
        const element = new Element();
        createdElements.push(element);
        return element;
      },
      body: new Element(),
    },
  });
  Object.defineProperty(g, "Chart", { configurable: true, value: Chart });
  const storage = new Map<string, string>();
  Object.defineProperty(g, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  const attempts = new Map<string, number>();
  const fetchStub = stub(globalThis, "fetch", (input) => {
    const url = String(input);
    const attempt = (attempts.get(url) ?? 0) + 1;
    attempts.set(url, attempt);
    return Promise.resolve().then(() => respond(url, attempt));
  });
  // Advance retry delays deterministically, without wall-clock waits.
  const timerStub = stub(
    globalThis,
    "setTimeout",
    ((callback: () => void, delay: number) => {
      assert(delay > 0 && delay <= 500, "retry delay is short and bounded");
      queueMicrotask(callback);
      return 0;
    }) as unknown as typeof setTimeout,
  );
  const listeners: [string, EventListenerOrEventListenerObject][] = [];
  const addListener = globalThis.addEventListener.bind(globalThis);
  const eventStub = stub(globalThis, "addEventListener", (type, listener) => {
    if (listener) {
      listeners.push([type, listener]);
      addListener(type, listener);
    }
  });
  try {
    const view = new g.GRQTrendView();
    view.today = new Date(2025, 5, 1);
    await check(view, elements);
  } finally {
    for (const [type, listener] of listeners) {
      globalThis.removeEventListener(type, listener);
    }
    eventStub.restore();
    timerStub.restore();
    fetchStub.restore();
    ["document", "Chart", "localStorage"].forEach((key, i) => {
      if (saved[i]) Object.defineProperty(globalThis, key, saved[i]!);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
}

function chartValues(view: View): number[][] {
  assert(view.chart, "a complete load draws the chart");
  return view.chart.data.datasets.map((dataset) =>
    dataset.data.map((point) => point.y)
  );
}

function assertFailed(
  view: View,
  elements: Record<string, Element>,
  url: string,
) {
  assertEquals(elements.trendError.style.display, "");
  assertStringIncludes(
    elements.trendError.textContent,
    "Failed to load trend data",
  );
  assertStringIncludes(elements.trendError.textContent, url);
  assertEquals(elements.trendLoading.style.display, "none");
  assertEquals(elements.trendEmpty.style.display, "none");
  assertEquals(elements.trendChartCard.style.display, "none");
  assertEquals(view.chart, null);
}

Deno.test("Trend load bounds file requests through body reads and preserves ordering", async () => {
  let active = 0;
  let peak = 0;
  await withView(async (url, attempt) => {
    const response = fileResponse(url, dates);
    active++;
    peak = Math.max(peak, active);
    const body = await response.text();
    return new Response(
      new ReadableStream({
        async pull(controller) {
          await Promise.resolve();
          active--;
          if (url === "scores/2024-10-15.csv" && attempt === 1) {
            controller.error(new TypeError("body interrupted"));
          } else {
            controller.enqueue(new TextEncoder().encode(body));
            controller.close();
          }
        },
      }, { highWaterMark: 0 }),
    );
  }, async (view, elements) => {
    await view.init();
    assert(peak <= 8, `Expected at most eight file requests, got ${peak}`);
    assertEquals(active, 0);
    assertAlmostEquals(chartValues(view)[0][0], 32);
    assertAlmostEquals(chartValues(view)[1][0], 40);
    elements.groupingSelect.value = "day";
    elements.groupingSelect.dispatchEvent(new Event("change"));
    assert(view.chart);
    assertEquals(
      view.chart.data.datasets.map((dataset) => dataset.label),
      ["Actual", "Target"],
    );
    for (const dataset of view.chart.data.datasets) {
      assertEquals(
        dataset.data.map((point) => point.x),
        [new Date(2024, 9, 15), new Date(2024, 9, 16), new Date(2024, 9, 17)],
      );
    }
    const values = chartValues(view);
    assertEquals(values.map((series) => series.length), [3, 3]);
    for (let i = 0; i < dates.length; i++) {
      assertAlmostEquals(values[0][i], 12 + i * 20);
      assertAlmostEquals(values[1][i], 20 + i * 20);
    }
    assertEquals(elements.trendError.style.display, "none");
  });
});

for (const failure of ["network", "HTTP", "body"] as const) {
  Deno.test(`Trend load recovers from a transient ${failure} failure without losing a date`, async () => {
    await withView((url, attempt) => {
      if (url === "scores/2024-10-15.csv" && attempt === 1) {
        if (failure === "network") {
          throw new TypeError("net::ERR_INSUFFICIENT_RESOURCES");
        }
        if (failure === "HTTP") return new Response("busy", { status: 503 });
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError("body interrupted"));
            },
          }),
        );
      }
      return fileResponse(url);
    }, async (view, elements) => {
      await view.init();
      assertAlmostEquals(chartValues(view)[0][0], 22);
      assertAlmostEquals(chartValues(view)[1][0], 30);
      assertEquals(elements.trendError.style.display, "none");
    });
  });
}

for (
  const [url, failure] of [
    ["scores/2024-10-15.csv", "503"],
    ["scores/2024-10-15.csv", "net::ERR_INSUFFICIENT_RESOURCES"],
    ["scores/2024-10-15.csv", "body interrupted"],
    ["scores/index.json", "503"],
    ["scores/index.json", "JSON"],
    ["market-indices.json", "503"],
  ]
) {
  Deno.test(`Trend load keeps error after controls change: ${url}, ${failure}`, async () => {
    let failures = 0;
    await withView((requested) => {
      if (requested === url) {
        failures++;
        if (failure === "net::ERR_INSUFFICIENT_RESOURCES") {
          throw new TypeError(failure);
        }
        if (failure === "body interrupted") {
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.error(new TypeError(failure));
              },
            }),
          );
        }
        return failure === "JSON"
          ? new Response("{")
          : new Response("service unavailable", { status: 503 });
      }
      return fileResponse(requested);
    }, async (view, elements) => {
      await view.init();
      assertFailed(view, elements, url);
      assertStringIncludes(elements.trendError.textContent, failure);
      assertEquals(failures, 3);
      elements.groupingSelect.value = "day";
      elements.groupingSelect.dispatchEvent(new Event("change"));
      assertFailed(view, elements, url);
      elements.starFilterSelect.value = "3";
      elements.starFilterSelect.dispatchEvent(new Event("change"));
      assertFailed(view, elements, url);
      const overlay = g.document!.getElementById("overlay-sp500");
      assert(overlay);
      overlay.checked = true;
      overlay.dispatchEvent(new Event("change"));
      assertFailed(view, elements, url);
    });
  });
}

for (const url of ["scores/index.json", "market-indices.json"]) {
  Deno.test(`Trend JSON load retries a parse failure: ${url}`, async () => {
    await withView((requested, attempt) => {
      return requested === url && attempt === 1
        ? new Response("{")
        : fileResponse(requested);
    }, async (view, elements) => {
      await view.init();
      assertAlmostEquals(chartValues(view)[0][0], 22);
      assertAlmostEquals(chartValues(view)[1][0], 30);
      assertEquals(elements.trendError.style.display, "none");
      const overlay = g.document!.getElementById("overlay-sp500");
      assert(overlay);
      overlay.checked = true;
      overlay.dispatchEvent(new Event("change"));
      assertEquals(view.chart!.data.datasets[2].label, "SP500");
      // First date returns 20%; the second starts at 120 and returns 0%.
      assertAlmostEquals(chartValues(view)[2][0], 10);
    });
  });

  Deno.test(`Trend JSON load treats 404 as absent data: ${url}`, async () => {
    await withView((requested) => {
      return requested === url
        ? new Response("not found", { status: 404 })
        : fileResponse(requested);
    }, async (view, elements) => {
      await view.init();
      assertEquals(elements.trendError.style.display, "none");
      if (url === "scores/index.json") {
        assertEquals(view.chart, null);
        assertEquals(elements.trendEmpty.style.display, "");
      } else {
        assertAlmostEquals(chartValues(view)[0][0], 22);
        assertAlmostEquals(chartValues(view)[1][0], 30);
      }
    });
  });
}

Deno.test("Trend controls cannot draw before the complete load succeeds", async () => {
  const body = Promise.withResolvers<Response>();
  const requested = Promise.withResolvers<void>();
  await withView((url) => {
    if (url === "market-indices.json") {
      requested.resolve();
      return body.promise;
    }
    return fileResponse(url);
  }, async (view, elements) => {
    const loading = view.init();
    await requested.promise;
    try {
      elements.groupingSelect.value = "day";
      elements.groupingSelect.dispatchEvent(new Event("change"));
      elements.starFilterSelect.value = "3";
      elements.starFilterSelect.dispatchEvent(new Event("change"));
      const overlay = g.document!.getElementById("overlay-sp500");
      assert(overlay);
      overlay.dispatchEvent(new Event("change"));
      assertEquals(view.chart, null);
      assertEquals(elements.trendChartCard.style.display, "none");
      assertEquals(elements.trendLoading.style.display, "");
    } finally {
      body.resolve(fileResponse("market-indices.json"));
      await loading;
    }
    assertAlmostEquals(chartValues(view)[0][0], 12);
    assertAlmostEquals(chartValues(view)[0][1], 32);
    assertEquals(elements.trendLoading.style.display, "none");
  });
});

Deno.test("Trend load accepts optional 404s without warning and controls still work", async () => {
  await withView((url) => {
    if (url.endsWith("-dividends.csv") || url.endsWith("-analysis.csv")) {
      return new Response("not found", { status: 404 });
    }
    return fileResponse(url);
  }, async (view, elements) => {
    await view.init();
    assertAlmostEquals(chartValues(view)[0][0], 20);
    assertAlmostEquals(chartValues(view)[1][0], 30);
    assertEquals(elements.trendError.style.display, "none");
    assertEquals(elements.trendChartCard.style.display, "");
    elements.groupingSelect.value = "day";
    elements.groupingSelect.dispatchEvent(new Event("change"));
    const actual = chartValues(view)[0];
    assertAlmostEquals(actual[0], 10);
    assertAlmostEquals(actual[1], 30);
    assertEquals(actual.length, 2);
    const overlay = g.document!.getElementById("overlay-sp500");
    assert(overlay);
    overlay.checked = true;
    overlay.dispatchEvent(new Event("change"));
    assertEquals(view.chart!.data.datasets[2].label, "SP500");
    assertAlmostEquals(chartValues(view)[2][0], 20);
    elements.starFilterSelect.value = "3";
    elements.starFilterSelect.dispatchEvent(new Event("change"));
    assertEquals(view.chart, null); // No rated stocks remain.
    assertEquals(elements.trendEmpty.style.display, "");
    assertEquals(elements.trendError.style.display, "none");
  });
});
