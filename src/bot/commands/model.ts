import { randomBytes } from "node:crypto";
import { type Context } from "grammy";

import { escapeHTML } from "../../format.js";
import type { PiSessionContext, PiSessionInfo, PiSessionModelOption, PiSessionService } from "../../pi-session.js";
import { type KeyboardItem } from "../keyboard.js";
import { renderPrefixedError } from "../message-rendering.js";
import type { TextOptions } from "../telegram-transport.js";

export interface PendingModelPicker {
  prefix: string;
  sessionId: string;
  currentModel?: string;
  models: PiSessionModelOption[];
  buttons: KeyboardItem[];
  extras: KeyboardItem[];
}

function filterModels(models: PiSessionModelOption[], query: string) {
  const match = /^provider:(\S+)\s*(.*)$/i.exec(query);
  const provider = match?.[1].toLowerCase();
  const search = (match?.[2] ?? query).toLowerCase();
  return models.filter((model) =>
    (!provider || model.provider.toLowerCase() === provider) &&
    `${model.provider}/${model.id} ${model.name}`.toLowerCase().includes(search),
  );
}

export function createModelCommandHandlers(deps: {
  getContextKey: (target: PiSessionContext) => string;
  getExistingSession: (target: PiSessionContext) => PiSessionService | undefined;
  getOrCreateSession: (target: PiSessionContext) => Promise<PiSessionService>;
  isBusy: (target: PiSessionContext) => boolean;
  refreshChatScopedCommands: (target: PiSessionContext, piSession: PiSessionService) => Promise<void>;
  pendingModelPicks: Map<string, PendingModelPicker>;
  beginSwitching: (target: PiSessionContext) => void;
  endSwitching: (target: PiSessionContext) => void;
  buildKeyboard: (
    items: KeyboardItem[],
    page: number,
    prefix: string,
    extraItems?: KeyboardItem[],
  ) => any;
  safeReply: (ctx: Context, text: string, options?: TextOptions, target?: PiSessionContext) => Promise<void>;
  safeEditMessage: (target: PiSessionContext, messageId: number, text: string, options?: TextOptions) => Promise<void>;
  surfaceStartupErrorDiagnostics: (ctx: Context, target: PiSessionContext, info: PiSessionInfo) => Promise<void>;
}) {
  const {
    getContextKey,
    getExistingSession,
    getOrCreateSession,
    isBusy,
    refreshChatScopedCommands,
    pendingModelPicks,
    beginSwitching,
    endSwitching,
    buildKeyboard,
    safeReply,
    safeEditMessage,
    surfaceStartupErrorDiagnostics,
  } = deps;

  const renderModelPicker = async (
    ctx: Context,
    target: PiSessionContext,
    piSession: PiSessionService,
    options?: { showAll?: boolean; messageId?: number; query?: string },
  ): Promise<void> => {
    const contextKey = getContextKey(target);
    pendingModelPicks.delete(contextKey);
    const query = options?.query ?? "";
    const showAll = options?.showAll ?? Boolean(query);
    const messageId = options?.messageId;
    const info = piSession.getInfo();
    const models = filterModels(await piSession.listModels(showAll), query);

    if (models.length === 0) {
      const message = query ? "No matching models. Try /model to clear the filter." : "No models available.";
      if (messageId) {
        await safeEditMessage(target, messageId, escapeHTML(message), { fallbackText: message });
      } else {
        await safeReply(ctx, escapeHTML(message), { fallbackText: message }, target);
      }
      return;
    }

    const prefix = `model_${randomBytes(6).toString("hex")}`;

    const modelButtons = models.map((model, index) => {
      const modelRef = `${model.provider}/${model.id}`;
      const nameSuffix = model.name && model.name !== model.id ? ` · ${model.name}` : "";
      const thinkingSuffix = model.thinkingLevel ? ` : ${model.thinkingLevel}` : "";
      return {
        label: `${model.current ? "✅ " : ""}${modelRef}${nameSuffix}${thinkingSuffix}`,
        callbackData: `${prefix}_${index}`,
      };
    });

    let extraButtons: KeyboardItem[] = [];
    const allModels = showAll ? models : await piSession.listModels(true);
    if (allModels.length > models.length) {
      extraButtons = [{ label: "Show all models", callbackData: `${prefix}_show_all` }];
    }
    const summary = summarizeProviders(allModels);
    pendingModelPicks.set(contextKey, {
      prefix, sessionId: info.sessionId, currentModel: info.model,
      models, buttons: modelButtons, extras: extraButtons,
    });

    const currentModelText = info.model ? `Current: ${info.model}` : "No model selected";
    const scopeHint = extraButtons.length > 0 ? "Showing the current Pi model scope." : undefined;
    const html = ["<b>Select a model</b>", escapeHTML(currentModelText), escapeHTML(summary), scopeHint ? `<i>${escapeHTML(scopeHint)}</i>` : undefined]
      .filter((line): line is string => line !== undefined)
      .join("\n");
    const fallbackText = ["Select a model", currentModelText, summary, scopeHint]
      .filter((line): line is string => line !== undefined)
      .join("\n");
    const replyMarkup = buildKeyboard(modelButtons, 0, prefix, extraButtons);

    if (messageId) {
      await safeEditMessage(target, messageId, html, { fallbackText, replyMarkup });
      return;
    }

    await safeReply(ctx, html, { fallbackText, replyMarkup }, target);
  };

  const handleModelCommand = async (ctx: Context, target: PiSessionContext, args = ""): Promise<void> => {
    const query = args.trim();
    const refresh = query.toLowerCase() === "refresh";
    if (refresh && isBusy(target)) {
      await safeReply(ctx, "Wait for the current prompt to finish.", {}, target);
      return;
    }
    const existing = getExistingSession(target);
    const hadActiveSession = existing?.hasActiveSession() === true;
    const piSession = await getOrCreateSession(target);

    if (!piSession.hasActiveSession()) {
      try {
        await piSession.newSession();
      } catch (error) {
        const failure = renderPrefixedError("Failed to create session", error);
        await safeReply(ctx, failure.text, {
          fallbackText: failure.fallbackText,
          parseMode: failure.parseMode,
        }, target);
        return;
      }
    }

    if (!hadActiveSession) {
      await surfaceStartupErrorDiagnostics(ctx, target, piSession.getInfo());
    }

    await refreshChatScopedCommands(target, piSession);
    if (!refresh) {
      await renderModelPicker(ctx, target, piSession, { query });
      return;
    }

    pendingModelPicks.delete(getContextKey(target));
    beginSwitching(target);
    try {
      let status: string;
      try {
        const warnings = await piSession.refreshModels();
        status = warnings.length ? warnings.join("\n").slice(0, 1000) : "Model catalog refreshed.";
      } catch {
        status = "Refresh failed. Showing the last available models.";
      }
      await safeReply(ctx, escapeHTML(status), { fallbackText: status }, target);
      await renderModelPicker(ctx, target, piSession, { showAll: true });
    } finally {
      endSwitching(target);
    }
  };

  return {
    renderModelPicker,
    handleModelCommand,
  };
}

function summarizeProviders(models: PiSessionModelOption[]): string {
  const counts = new Map<string, number>();
  for (const model of models) {
    counts.set(model.provider, (counts.get(model.provider) ?? 0) + 1);
  }
  const parts = [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([provider, count]) => `${provider} (${count})`);
  return `Providers: ${parts.join(" • ")}`.slice(0, 1800);
}
