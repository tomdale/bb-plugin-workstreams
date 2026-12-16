import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Toaster } from "sonner";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { WorkstreamIcon } from "../src/app/WorkstreamIcon";
import { WorkstreamName } from "../src/app/WorkstreamName";
import { RecapCardPreview } from "../src/app/composer/RecapCard";
import { examples, type GalleryExample } from "./examples";
import {
  PreviewWidthProvider,
  Section,
  Segmented,
  Stage,
  type PreviewWidth,
} from "./ExampleFrame";
import "./app.css";

type Theme = "light" | "dark" | "system";

const groups = ["Foundations", "Primitives", "Components"] as const;
const introductionSource = `import { WorkstreamIcon } from "../src/app/WorkstreamIcon";
import { WorkstreamName } from "../src/app/WorkstreamName";
import { RecapCardPreview } from "../src/app/composer/RecapCard";

<WorkstreamIcon />
<WorkstreamName name="Workstreams: Design system" />
<RecapCardPreview
  layout="minimal"
  recap={{
    id: "gallery-introduction",
    turnId: "gallery-turn",
    at: 0,
    state: "complete",
    headline: "Prepared the release summary",
    latest: [{ text: "Grouped results with their review steps" }],
    review: [{ text: "Review the receipt and discount changes together" }],
    links: [],
    next: [],
  }}
/>`;

const themeOptions = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
] as const;

const widthOptions = [
  { value: "wide", label: "Wide" },
  { value: "narrow", label: "Narrow" },
  { value: "phone", label: "Phone" },
] as const;

function pageFromHash() {
  try {
    return decodeURIComponent(window.location.hash.slice(1)) || "introduction";
  } catch {
    return "introduction";
  }
}

function pageHref(id: string) {
  return `#${encodeURIComponent(id)}`;
}

function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark" || value === "system";
}

function initialThemeFromQuery(): Theme {
  try {
    const param = new URLSearchParams(window.location.search).get("theme");
    if (isTheme(param)) return param;
  } catch {}
  return "system";
}

function IntroductionPreview() {
  return (
    <div className="gallery-intro-preview gallery-trim">
      <div className="gallery-workstream">
        <WorkstreamIcon />
        <WorkstreamName name="Workstreams: Design system" />
      </div>
      <RecapCardPreview
        layout="minimal"
        recap={{
          id: "gallery-introduction",
          turnId: "gallery-turn",
          at: 0,
          state: "complete",
          headline: "Prepared the release summary",
          latest: [{ text: "Grouped results with their review steps" }],
          review: [
            { text: "Review the receipt and discount changes together" },
          ],
          links: [],
          next: [],
        }}
      />
    </div>
  );
}

function Introduction() {
  return (
    <>
      <div className="gallery-section">
        <Stage
          size="lg"
          align="center"
          label="Identity and recap"
          sources={[
            "src/app/WorkstreamName.tsx",
            "src/app/composer/RecapCard.tsx",
          ]}
          source={introductionSource}
        >
          <IntroductionPreview />
        </Stage>
      </div>
      {groups.map((group) => (
        <Section key={group} title={group}>
          <ul className="gallery-index">
            {examples
              .filter((entry) => entry.group === group)
              .map((entry) => (
                <li key={entry.id}>
                  <a href={pageHref(entry.id)}>{entry.title}</a>
                  <p>{entry.description}</p>
                </li>
              ))}
          </ul>
        </Section>
      ))}
    </>
  );
}

/** Section headings of the rendered page, for "On this page". */
function useSections(page: string, root: HTMLElement | null) {
  const [sections, setSections] = useState<{ id: string; title: string }[]>([]);
  useLayoutEffect(() => {
    if (!root) return;
    const read = () =>
      [...root.querySelectorAll("[data-gallery-section] > div > h2[id]")].map(
        (heading) => ({ id: heading.id, title: heading.textContent ?? "" }),
      );
    // Measures rendered section headings from the DOM after page switch.
    // eslint-disable-next-line react/set-state-in-effect
    setSections(read());
  }, [page, root]);
  return sections;
}

function useActiveSection(ids: readonly string[]) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!ids.length) return;
    const update = () => {
      const offset = 96;
      let current = ids[0]!;
      for (const id of ids) {
        const element = document.getElementById(id);
        if (element && element.getBoundingClientRect().top <= offset)
          current = id;
      }
      const atEnd =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 2;
      setActive(atEnd ? ids[ids.length - 1]! : current);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [ids]);
  return active;
}

function OnThisPage({
  sections,
}: {
  sections: readonly { id: string; title: string }[];
}) {
  const active = useActiveSection(sections.map((section) => section.id));
  if (sections.length < 2) return null;
  return (
    <nav className="gallery-toc" aria-label="On this page">
      <h2>On this page</h2>
      <ul>
        {sections.map((section) => (
          <li key={section.id}>
            <button
              type="button"
              aria-current={active === section.id ? "location" : undefined}
              onClick={() => {
                const heading = document.getElementById(section.id);
                heading?.scrollIntoView({ block: "start" });
                heading?.focus({ preventScroll: true });
              }}
            >
              {section.title}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function matches(entry: GalleryExample, search: string) {
  return `${entry.title} ${entry.group} ${entry.description}`
    .toLocaleLowerCase()
    .includes(search);
}

export default function App() {
  const [page, setPage] = useState(pageFromHash);
  const [query, setQuery] = useState("");
  const [theme, setTheme] = useState<Theme>(initialThemeFromQuery);
  const [width, setWidth] = useState<PreviewWidth>("wide");
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const example = examples.find((entry) => entry.id === page);
  // The playground is its own page; its old gallery address forwards to it.
  if (page === "sidebar-playground") window.location.replace("./sidebar.html");
  const isIntroduction = page === "introduction";
  const needle = query.trim().toLocaleLowerCase();
  const visibleExamples = examples.filter((entry) => matches(entry, needle));
  const showIntroduction = "introduction".includes(needle);
  const showSidebarPlayground = "sidebar playground".includes(needle);
  const sections = useSections(page, content);

  useEffect(() => {
    const onHashChange = () => {
      setPage(pageFromHash());
      setNavigationOpen(false);
      window.scrollTo(0, 0);
      requestAnimationFrame(() =>
        heading.current?.focus({ preventScroll: true }),
      );
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // BB's Gallery tab posts its theme instead of reloading the frame, so the
  // open page and its knobs survive a theme change.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || window.parent === window) return;
      const data = event.data as { type?: unknown; theme?: unknown } | null;
      if (data?.type === "workstreams-gallery-theme" && isTheme(data.theme))
        setTheme(data.theme);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark =
        theme === "dark" || (theme === "system" && preference.matches);
      document.documentElement.classList.toggle("dark", dark);
      document.documentElement.classList.toggle("light", !dark);
      document.documentElement.style.colorScheme = dark ? "dark" : "light";
    };
    apply();
    preference.addEventListener("change", apply);
    return () => preference.removeEventListener("change", apply);
  }, [theme]);

  // "/" jumps to search from anywhere outside a text field.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setNavigationOpen(false);
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey)
        return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]"))
        return;
      event.preventDefault();
      setNavigationOpen(true);
      requestAnimationFrame(() => search.current?.focus());
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const title = isIntroduction
    ? "Introduction"
    : (example?.title ?? "Page not found");
  const description = isIntroduction
    ? "BB is the foundation. Workstreams adds identity, attention, and state."
    : (example?.description ??
      "This address does not match a design-system page.");

  useEffect(() => {
    document.title = `${title}: Workstreams design system`;
  }, [title]);

  const openFirstResult = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape" && query) {
        event.stopPropagation();
        setQuery("");
        return;
      }
      if (event.key !== "Enter") return;
      const first = showIntroduction ? "introduction" : visibleExamples[0]?.id;
      if (first) window.location.hash = pageHref(first);
    },
    [query, showIntroduction, visibleExamples],
  );

  return (
    <div
      className="gallery-shell"
      data-bb-plugin="workstreams"
      data-navigation-open={navigationOpen}
    >
      <a
        className="gallery-skip"
        href="#gallery-main"
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus();
        }}
      >
        Skip to content
      </a>

      <aside id="gallery-navigation" className="gallery-rail">
        <a className="gallery-identity" href={pageHref("introduction")}>
          <WorkstreamIcon className="gallery-identity-mark" />
          <span>Design system</span>
        </a>
        <div className="gallery-search">
          <Input
            ref={search}
            type="search"
            aria-label="Search pages"
            placeholder="Search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={openFirstResult}
          />
        </div>
        <nav aria-label="Design system" className="gallery-nav">
          {(showIntroduction || showSidebarPlayground) && (
            <ul className="gallery-nav-list">
              {showIntroduction && (
                <li>
                  <a
                    className="gallery-nav-link"
                    href={pageHref("introduction")}
                    aria-current={isIntroduction ? "page" : undefined}
                    onClick={() => setNavigationOpen(false)}
                  >
                    Introduction
                  </a>
                </li>
              )}
              {showSidebarPlayground && (
                <li>
                  <a className="gallery-nav-link" href="./sidebar.html">
                    {
                      "Sidebar playground" /* slop-ok: 2 Existing destination name, outside this cleanup */
                    }
                  </a>
                </li>
              )}
            </ul>
          )}
          {groups.map((group) => {
            const entries = visibleExamples.filter(
              (entry) => entry.group === group,
            );
            if (!entries.length) return null;
            return (
              <section className="gallery-nav-group" key={group}>
                <h2>{group}</h2>
                <ul className="gallery-nav-list">
                  {entries.map((entry) => (
                    <li key={entry.id}>
                      <a
                        className="gallery-nav-link"
                        href={pageHref(entry.id)}
                        aria-current={page === entry.id ? "page" : undefined}
                        onClick={() => setNavigationOpen(false)}
                      >
                        {entry.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {!showIntroduction &&
            !showSidebarPlayground &&
            visibleExamples.length === 0 && (
              <p className="gallery-no-results" role="status">
                No pages match “{query}”.
              </p>
            )}
        </nav>
      </aside>
      <div
        className="gallery-scrim"
        aria-hidden="true"
        onClick={() => setNavigationOpen(false)}
      />

      <main className="gallery-main" id="gallery-main" ref={main} tabIndex={-1}>
        <header className="gallery-bar">
          <Button
            variant="ghost"
            size="sm"
            className="gallery-menu-button"
            aria-expanded={navigationOpen}
            aria-controls="gallery-navigation"
            onClick={() => setNavigationOpen((open) => !open)}
          >
            Pages
          </Button>
          <h1 ref={heading} tabIndex={-1}>
            {title}
          </h1>
          <div
            className="gallery-bar-controls"
            role="group"
            aria-label="Preview controls"
            data-gallery-controls=""
          >
            <Segmented<PreviewWidth>
              label="Preview width"
              value={width}
              onChange={setWidth}
              options={widthOptions}
            />
            <Segmented<Theme>
              label="Theme"
              value={theme}
              onChange={setTheme}
              options={themeOptions}
            />
          </div>
        </header>

        <div
          className="gallery-page"
          data-full-width={example?.fullWidth || undefined}
        >
          <article className="gallery-document">
            <p className="gallery-lede">{description}</p>
            {isIntroduction || example ? (
              <PreviewWidthProvider width={width}>
                <div
                  className="gallery-specimen-content"
                  key={page}
                  ref={setContent}
                >
                  {isIntroduction ? <Introduction /> : example?.render()}
                </div>
              </PreviewWidthProvider>
            ) : (
              <Button asChild variant="outline" className="gallery-return">
                <a href={pageHref("introduction")}>Back to introduction</a>
              </Button>
            )}
          </article>
          {!example?.fullWidth && <OnThisPage sections={sections} />}
        </div>
      </main>
      <Toaster position="bottom-right" theme={theme} />
    </div>
  );
}
