/**
 * Building blocks for design-system pages.
 *
 * A page is a stack of `Section`s under the shell's title. Each section holds
 * one `Stage`: a tinted canvas with an optional toolbar of knobs above it and
 * an optional footer with source links and the example code below it. Only
 * the canvas's inner container carries `data-gallery-specimen`; it follows the
 * shell's preview width, and knobs, notes, and activity stay outside it so a
 * specimen holds nothing but the component under test.
 *
 * A page opens with a lead stage (`size="lg"`) that carries the page's example
 * code, then one `Section` per variant axis. Knobs are `Segmented`, `Toggle`,
 * `TextKnob`, and `ToolbarButton`, grouped with `ToolbarRow` when a toolbar
 * holds more than one line of them.
 */
import {
  createContext,
  useContext,
  useId,
  useState,
  type ReactNode,
} from "react";
import * as RadioGroup from "@radix-ui/react-radio-group";
import { Icon } from "../components/ui/icon";
import { Switch } from "../src/app/primitives";

export type GalleryMode = "standalone" | "embedded";
const GalleryModeContext = createContext<GalleryMode>("standalone");

export function GalleryModeProvider({
  mode,
  children,
}: {
  mode: GalleryMode;
  children: ReactNode;
}) {
  return (
    <GalleryModeContext.Provider value={mode}>
      {children}
    </GalleryModeContext.Provider>
  );
}

export function useGalleryMode(): GalleryMode {
  return useContext(GalleryModeContext);
}

export type PreviewWidth = "wide" | "narrow" | "phone";
const WidthContext = createContext<PreviewWidth>("wide");

export function PreviewWidthProvider({
  width,
  children,
}: {
  width: PreviewWidth;
  children: ReactNode;
}) {
  return (
    <WidthContext.Provider value={width}>{children}</WidthContext.Provider>
  );
}

const REPOSITORY =
  "https://github.com/tomdale/bb-plugin-workstreams/blob/main/";

/** Lowercase, hyphenated, and prefixed so it cannot collide with a page id. */
export function sectionId(title: string) {
  return `section-${title
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`;
}

/**
 * One titled part of a page. The shell lists every section's heading in the
 * page's "On this page" navigation.
 */
export function Section({
  title,
  description,
  children,
}: {
  title: string;
  /** One or two sentences, only when the heading cannot say it. */
  description?: ReactNode;
  children: ReactNode;
}) {
  const id = sectionId(title);
  return (
    <section
      className="gallery-section"
      aria-labelledby={id}
      data-gallery-section=""
    >
      <div className="gallery-section-heading">
        <h2 id={id}>{title}</h2>
        {description && (
          <p className="gallery-section-description">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

/**
 * The frame around live components: knobs above, the specimen canvas, then
 * source links and the example code. The canvas's inner container follows the
 * shell's preview width.
 */
export function Stage({
  label,
  controls,
  sources = [],
  source,
  size = "md",
  align = "start",
  flush = false,
  children,
}: {
  /** Names the specimen region for assistive technology. */
  label?: string;
  /** Knobs that change this stage's specimen; drawn in a toolbar above it. */
  controls?: ReactNode;
  /** Repository-relative component files, linked in the footer. */
  sources?: readonly string[];
  /** Example code, shown by the footer's View source button. */
  source?: string;
  /** `lg` gives a page's lead specimen more room. */
  size?: "md" | "lg";
  /** `center` centers a specimen narrower than the canvas. */
  align?: "start" | "center";
  /** Removes outer canvas padding so ruled grids and specimen tables span edge to edge. */
  flush?: boolean;
  children: ReactNode;
}) {
  const width = useContext(WidthContext);
  const [open, setOpen] = useState(false);
  const sourceId = useId();
  const hasFooter = sources.length > 0 || source !== undefined;
  return (
    // slop-ok: 1 User-requested diagonal hatch mat separates live specimens from gallery chrome
    <div className="gallery-stage" data-size={size}>
      {controls && (
        <div
          className="gallery-stage-toolbar"
          role="group"
          aria-label={label ? `${label} options` : "Example options"}
          data-gallery-controls=""
        >
          {controls}
        </div>
      )}
      <div
        className="gallery-stage-canvas"
        data-gallery-preview-width={width}
        data-align={align}
        data-flush={flush || undefined}
      >
        <div
          className="gallery-specimen-container"
          data-width={width}
          data-gallery-specimen=""
          role={label ? "region" : undefined}
          aria-label={label}
        >
          {flush ? (
            children
          ) : (
            <div className="gallery-specimen-well">{children}</div>
          )}
        </div>
      </div>
      {hasFooter && (
        <div className="gallery-stage-footer">
          <SourceLinks sources={sources} />
          {source !== undefined && (
            <button
              type="button"
              className="gallery-stage-button"
              aria-expanded={open}
              aria-controls={sourceId}
              onClick={() => setOpen(!open)}
            >
              {open ? "Hide source" : "View source"}
            </button>
          )}
        </div>
      )}
      {source !== undefined && open && (
        <SourceCode id={sourceId} source={source} />
      )}
    </div>
  );
}

function SourceLinks({ sources }: { sources: readonly string[] }) {
  if (!sources.length) return <span />;
  return (
    <ul className="gallery-source-links" aria-label="Component source">
      {sources.map((file) => (
        <li key={file}>
          <a
            href={`${REPOSITORY}${file}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {file}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Copies through the Clipboard API, or a selection where a sandbox lacks it. */
async function copyText(text: string, fallback: HTMLElement | null) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (!fallback) return false;
    const range = document.createRange();
    range.selectNodeContents(fallback);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const copied = document.execCommand("copy");
    selection?.removeAllRanges();
    return copied;
  }
}

export function SourceCode({ id, source }: { id?: string; source: string }) {
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState<HTMLElement | null>(null);
  return (
    <div className="gallery-source" id={id}>
      <button
        type="button"
        className="gallery-stage-button gallery-source-copy"
        onClick={() => {
          void (async () => {
            if (await copyText(source, code)) {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            }
          })();
        }}
      >
        <Icon name={copied ? "Check" : "Copy"} className="size-3.5" />
        {copied ? "Copied" : "Copy"}
      </button>
      <pre role="region" tabIndex={0} aria-label="Example source code">
        <code ref={setCode}>{source}</code>
      </pre>
    </div>
  );
}

/**
 * A single choice drawn as one segmented control. Every option stays visible
 * so a variant is one click away, not a menu away.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  showLabel = false,
}: {
  /** The accessible name, and the visible label when `showLabel` is set. */
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  showLabel?: boolean;
}) {
  const control = (
    <RadioGroup.Root
      aria-label={label}
      value={value}
      orientation="horizontal"
      onValueChange={(next) => {
        const option = options.find((item) => item.value === next);
        if (option) onChange(option.value);
      }}
      className="gallery-segmented"
    >
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          className="gallery-segment"
        >
          {option.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
  if (!showLabel) return control;
  return (
    <div className="gallery-knob">
      <span className="gallery-knob-label" aria-hidden="true">
        {label}
      </span>
      {control}
    </div>
  );
}

/** A labeled on/off knob for a stage toolbar. */
export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="gallery-knob gallery-toggle">
      <span className="gallery-knob-label">{label}</span>
      <Switch size="sm" label={label} checked={checked} onChange={onChange} />
    </label>
  );
}

/** A labeled text field for a stage toolbar. */
export function TextKnob({
  label,
  value,
  invalid = false,
  onChange,
}: {
  label: string;
  value: string;
  invalid?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="gallery-knob">
      <span className="gallery-knob-label">{label}</span>
      <input
        className="gallery-text-knob"
        value={value}
        aria-invalid={invalid || undefined}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/** A one-shot action in a stage toolbar, such as resetting the specimen. */
export function ToolbarButton({
  disabled = false,
  onClick,
  children,
}: {
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="gallery-toolbar-button"
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/**
 * One line of a toolbar that holds several, so related knobs wrap together.
 * `ToolbarButton`s in an `end` row sit at its trailing edge.
 */
export function ToolbarRow({
  end,
  children,
}: {
  /** Actions drawn at the row's trailing edge. */
  end?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="gallery-toolbar-row">
      {children}
      {end && <div className="gallery-toolbar-end">{end}</div>}
    </div>
  );
}

/** Text beside a stage, outside the specimen: outcomes and short notes. */
export function GalleryNotes({ children }: { children: ReactNode }) {
  return (
    <div className="gallery-notes" data-gallery-documentation="">
      {children}
    </div>
  );
}

/**
 * The outcome of the last interaction, newest first, with earlier outcomes
 * behind a disclosure. Renders nothing until something happens.
 */
export function GalleryActivity({ entries }: { entries: readonly string[] }) {
  if (!entries.length) return null;
  return (
    <GalleryNotes>
      <p role="status" aria-atomic="true">
        {entries[0]}
      </p>
      {entries.length > 1 && (
        <details>
          <summary>Earlier actions</summary>
          <ol>
            {entries.slice(1).map((entry, index) => (
              <li key={index}>{entry}</li>
            ))}
          </ol>
        </details>
      )}
    </GalleryNotes>
  );
}

/** Lays preset variants side by side in a ruled specimen grid; each `Variant` is one labeled cell. */
export function Variants({
  minWidth = "22rem",
  children,
}: {
  /** Narrowest column the grid will create. */
  minWidth?: string;
  children: ReactNode;
}) {
  return (
    <div className="gallery-variants-frame">
      <div
        className="gallery-variants"
        style={{
          gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${minWidth}), 1fr))`,
        }}
      >
        {children}
      </div>
    </div>
  );
}

export function Variant({
  label,
  wide = false,
  fit = false,
  note,
  hideLabel = false,
  children,
}: {
  /** Names the specimen; shown above it unless `hideLabel` is set. */
  label: string;
  /** For a single-specimen wrapper whose section heading already names it. */
  hideLabel?: boolean;
  /** What to look for, when the difference is easy to miss. */
  note?: string;
  /** Spans the whole row, for specimens that need the room. */
  wide?: boolean;
  /** Shrinks the variant well to hug a compact intrinsic-width specimen. */
  fit?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="gallery-variant"
      data-fit={fit || undefined}
      style={wide ? { gridColumn: "1 / -1" } : undefined}
    >
      {!hideLabel && (
        <div className="gallery-variant-heading">
          <h3>{label}</h3>
          {note && <p>{note}</p>}
        </div>
      )}
      <div className="gallery-variant-body">{children}</div>
    </div>
  );
}

export interface VariantTableRow {
  /** Distinct name for this variant, shown in the leading label column. */
  label: string;
  /** Live component specimen, mounted on the diagonal hatch mat column. */
  specimen: ReactNode;
  /** Optional short explanation of when this variant appears or how it differs. */
  note?: ReactNode;
}

/**
 * Lays compact or inline component variants in a structured table so every
 * variant has an explicit label beside a hatched specimen cell.
 */
export function VariantTable({
  rows,
  labelHeader = "Variant",
  specimenHeader = "Specimen",
  noteHeader = "Notes",
}: {
  rows: readonly VariantTableRow[];
  labelHeader?: string;
  specimenHeader?: string;
  noteHeader?: string;
}) {
  const hasNotes = rows.some((row) => row.note !== undefined);
  return (
    <div className="gallery-variant-table-wrap">
      <table className="gallery-variant-table">
        <thead>
          <tr>
            <th scope="col">{labelHeader}</th>
            <th scope="col">{specimenHeader}</th>
            {hasNotes && <th scope="col">{noteHeader}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td className="gallery-variant-table-specimen">
                <div className="gallery-variant-table-cell">{row.specimen}</div>
              </td>
              {hasNotes && (
                <td className="gallery-variant-table-note">{row.note ?? ""}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
