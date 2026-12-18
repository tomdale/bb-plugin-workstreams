import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useComposer, useRpc, useSdk } from "@get-bb/plugin-sdk/app";
import type { RpcContract } from "../../server/contract.ts";
import type { Preview } from "../../server/preview.ts";
import {
  acquireRoutingModel,
  NewWork as NewWorkModel,
  releaseRoutingModel,
  submittedIdentity,
  type NewWorkViewState,
} from "./new-work.ts";
import { useDebugMode } from "../debug/debug.ts";
import { NewWorkDebug } from "./NewWorkDebug.tsx";
import { createPortal } from "react-dom";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { useHostPickerRow } from "./host-picker-row.ts";
import { WorkstreamPicker } from "./WorkstreamPicker.tsx";
import { takeComposerPreset } from "./preset.ts";
import { workstreamProject } from "../../domain/workstreamProject.ts";
import { ComposerPullRequests } from "./ComposerPullRequests.tsx";
import {
  notifyNewThreadSubmitted,
  observeComposerSendModifier,
  registerNewThreadSubmitter,
} from "../upNext/advanceOnSend.ts";

export function NewThreadRouting() {
  const rpc = useRpc<RpcContract>();
  const composer = useComposer();
  const sdk = useSdk();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [checkedRoot, setCheckedRoot] = useState(false);
  const [model, setModel] = useState<NewWorkModel | null>(null);
  const [composerRoot, setComposerRoot] = useState<HTMLElement | null>(null);
  const composerRef = useRef(composer);
  useEffect(() => {
    composerRef.current = composer;
  });

  useEffect(() => {
    const primary = root?.closest<HTMLElement>(
      '[data-app-composer-role="primary"]',
    );
    const scope = composer.scope;
    if (!root) return;
    if (
      !primary ||
      primary.closest('[role="dialog"]') ||
      scope.kind !== "new-thread"
    ) {
      // Inspects live host DOM ancestors once the banner mounts.
      // eslint-disable-next-line react/set-state-in-effect
      setCheckedRoot(true);
      return;
    }
    setCheckedRoot(true);
    setComposerRoot(primary);
    const draftKey = composer.key;
    // One model per draft, shared by every live banner for it and kept across
    // the remount a project change causes.
    const nativeModel = acquireRoutingModel(
      draftKey,
      () =>
        new NewWorkModel({
          route: async (prompt, pickedProjectId) =>
            (await rpc.call("preview", {
              prompt,
              pickedProjectId,
              draftKey,
            })) as Preview,
          cancelRoute: () => {
            void rpc.call("previewCancel", { draftKey }).catch(() => {});
          },
          reportIdentity: (report) =>
            rpc.call("draftIdentity", { draftKey, ...report }),
        }),
    );
    // Opened from a workstream's ＋ (sidebar, Overview, or Todo): start the
    // thread in that workstream and seed its project once on open so it never
    // inherits an unrelated repo from the previous New thread.
    const preset = takeComposerPreset();
    let live = true;
    if (preset) {
      nativeModel.selectWorkstream(preset.target, preset.label);
      void (async () => {
        const [tree, projects, prefsResult] = await Promise.all([
          rpc.call("tree", null),
          sdk.projects.list({}),
          rpc.call("prefs", null).catch(() => null),
        ]);
        if (!live || nativeModel.hasUserProjectChoice()) return;
        const destination = preset.target.sectionId
          ? tree.groups[preset.target.sectionId]
          : preset.target.workstreamId;
        if (!destination) return;
        const available = new Set(projects.map((project) => project.id));
        const projectId = workstreamProject(
          destination,
          tree.workstreams,
          tree.unanimousProjects,
          available,
          prefsResult?.prefs?.newWork?.defaultProjectId,
        );
        const current = shownProject(nativeModel, composerRef.current);
        if (current === projectId) return;
        nativeModel.markPresetProject(projectId);
        await composerRef.current.setSelection({ projectId });
      })().catch((error) => {
        if (live) nativeModel.reportError(error);
      });
    }
    nativeModel.observe(composer.text);
    nativeModel.observeSelection(composer.selection);
    setModel(nativeModel);
    // BB clears the draft after sending it; the next draft starts over.
    const unsubscribe = composer.onSubmitted(() => {
      nativeModel.markSubmitted();
      notifyNewThreadSubmitted();
      void rpc.call("noteNewThreadSubmit", null).catch(() => {});
    });
    const unregisterSubmitter = registerNewThreadSubmitter(draftKey, () =>
      send(nativeModel, composerRef.current),
    );
    const stopSendModifier = observeComposerSendModifier(primary, null);
    return () => {
      live = false;
      stopSendModifier();
      unregisterSubmitter();
      unsubscribe();
      releaseRoutingModel(draftKey, nativeModel);
      setModel((current) => (current === nativeModel ? null : current));
      setComposerRoot(null);
    };
  }, [composer, composer.scope.kind, root, rpc, sdk]);

  // Separate effects, so a kept-alive view re-reports its selection only when
  // its own selection changes, not on every keystroke.
  useEffect(() => {
    model?.observe(composer.text);
  }, [composer.text, model]);
  useEffect(() => {
    model?.observeSelection(composer.selection);
  }, [composer.selection, model]);

  const state = useSyncExternalStore(
    model?.subscribeView ?? emptySubscribe,
    model?.viewSnapshot ?? emptySnapshot,
  );

  useEffect(() => {
    // The host composer submits through BB's own thread creation; the
    // destination the picker shows — picked, inherited, or settled preview —
    // travels as submit metadata the server's dispatch hook files the thread by.
    if (!model) return;
    const primary = root?.closest<HTMLElement>(
      '[data-app-composer-role="primary"]',
    );
    if (!primary || primary.closest('[role="dialog"]')) return;
    let sending = false;
    const composing = new WeakSet<Element>();
    const setComposing = (event: CompositionEvent) => {
      if (!(event.target instanceof Element)) return;
      if (event.type === "compositionstart") composing.add(event.target);
      else composing.delete(event.target);
    };
    const sendDraft = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const current = composerRef.current;
      if (sending || current.isSubmitting) return;
      sending = true;
      void send(model, current).finally(() => {
        sending = false;
      });
    };
    const localForm = (target: Element) =>
      target.closest("form[data-promptbox]") &&
      target.closest("[data-app-composer-role]") === primary;
    const submit = (event: SubmitEvent) => {
      if (
        !event.defaultPrevented &&
        event.target instanceof HTMLFormElement &&
        localForm(event.target)
      )
        sendDraft(event);
    };
    const keydown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        event.key !== "Enter" ||
        event.defaultPrevented ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        !(target instanceof Element) ||
        composing.has(target) ||
        !localForm(target) ||
        !target.closest(
          'textarea, input:is(:not([type]), [type="text"]), [contenteditable="true"][role="textbox"]',
        ) ||
        target.closest(
          '[role="menu"], [role="listbox"], [role="dialog"], [data-popover-content], [data-slot="popover-content"], [aria-expanded="true"]',
        ) ||
        primary.querySelector("[data-promptbox-typeahead-menu]") ||
        window.matchMedia?.("(pointer: coarse)").matches ||
        composerRef.current.isEmpty ||
        composerRef.current.isSubmittingBlocked
      )
        return;
      // BB's editor handles Enter directly. Capture before it sends so the
      // key can't reach either the editor's handler or native form submission.
      if (event.repeat) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else {
        sendDraft(event);
      }
    };
    primary.addEventListener("submit", submit, true);
    primary.addEventListener("keydown", keydown, true);
    primary.addEventListener("compositionstart", setComposing, true);
    primary.addEventListener("compositionend", setComposing, true);
    return () => {
      primary.removeEventListener("submit", submit, true);
      primary.removeEventListener("keydown", keydown, true);
      primary.removeEventListener("compositionstart", setComposing, true);
      primary.removeEventListener("compositionend", setComposing, true);
    };
  }, [model, root]);

  // The picker row sits below the prompt box, outside this banner, so on a
  // wide screen the field is portaled into it. A phone's row is full with BB's
  // own project, environment and branch chips, so there the field takes a line
  // of its own in this banner, above the prompt box. The status text is then
  // announced but not drawn; the chip's ✦ pulses while it classifies.
  const compact = useIsCompactViewport();
  const pickerRow = useHostPickerRow(model && !compact ? composerRoot : null);
  const picker = model ? (
    <>
      <WorkstreamPicker newWork={model} />
      <span
        role="status"
        aria-live="polite"
        className={
          compact ? "sr-only" : "ws-picker-status text-xs text-muted-foreground"
        }
      >
        {state.classifying ? "Organizing…" : ""}
      </span>
    </>
  ) : null;
  return checkedRoot && !model ? null : (
    <div ref={setRoot}>
      {model ? (
        <div className="ws-native-new-thread-routing">
          {pickerRow ? (
            createPortal(picker, pickerRow)
          ) : (
            <div
              className={
                compact
                  ? "ws-route-strip"
                  : "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3.5"
              }
            >
              {picker}
            </div>
          )}
          <ComposerPullRequests pullRequests={state.pullRequests} />
          {state.error ? (
            <p key={state.errors} role="alert" className="ws-composer-error">
              {state.error}
            </p>
          ) : null}
          <DebugSection newWork={model} />
        </div>
      ) : null}
    </div>
  );
}

/** The project the composer shows. */
function shownProject(
  model: NewWorkModel,
  composer: ReturnType<typeof useComposer>,
): string | null {
  const { scope } = composer;
  return (
    model.snapshot().selection?.projectId ??
    composer.selection?.projectId ??
    (scope.kind === "new-thread" ? scope.projectId : null)
  );
}

/** Sends the draft with the workstream the composer shows. */
async function send(
  model: NewWorkModel,
  composer: ReturnType<typeof useComposer>,
) {
  try {
    const identity = submittedIdentity(model.snapshot());
    await composer.submit({
      experimental_data: {
        draftKey: composer.key,
        ...(identity ? { identity } : {}),
      },
    });
  } catch (error) {
    model.reportError(error);
  }
}

/** New work's Debug section, mounted only once the banner is active. */
function DebugSection({ newWork }: { newWork: NewWorkModel }) {
  return useDebugMode("composer") ? <NewWorkDebug newWork={newWork} /> : null;
}

function emptySubscribe() {
  return () => {};
}

const emptySnapshot = () => EMPTY_STATE;
const EMPTY_STATE: NewWorkViewState = {
  identity: null,
  decision: null,
  pullRequests: [],
  classifying: false,
  error: null,
  errors: 0,
};
