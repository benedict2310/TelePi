import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import {
	resolveModelScopeWithDiagnostics,
	type ModelRegistry,
	type ModelRuntime,
	type ScopedModel,
	type SettingsManager,
} from "@earendil-works/pi-coding-agent";

export async function resolveScopedModels(
	settingsManager: SettingsManager,
	modelRuntime: ModelRuntime,
) {
	const patterns = settingsManager.getEnabledModels()?.map((p) => p.trim()).filter(Boolean);
	if (!patterns?.length) {
		return { scopedModels: [], diagnostics: [] };
	}
	return resolveModelScopeWithDiagnostics(patterns, modelRuntime);
}

export function resolveInitialScopedModelSelection(options: {
	configuredModel: Model<Api> | undefined;
	scopedModels: ScopedModel[];
	settingsManager: SettingsManager;
	modelRegistry: ModelRegistry;
	hasExistingSession: boolean;
}): { model: Model<Api> | undefined; thinkingLevel?: ThinkingLevel } {
	const {
		configuredModel,
		scopedModels,
		settingsManager,
		modelRegistry,
		hasExistingSession,
	} = options;

	if (configuredModel || hasExistingSession || scopedModels.length === 0) {
		return { model: configuredModel, thinkingLevel: undefined };
	}

	const defaultProvider = settingsManager.getDefaultProvider();
	const defaultModelId = settingsManager.getDefaultModel();
	const defaultModel =
		defaultProvider && defaultModelId
			? modelRegistry.find(defaultProvider, defaultModelId)
			: undefined;

	const selectedScopedModel = defaultModel
		? scopedModels.find(
				(scoped) =>
					scoped.model.provider === defaultModel.provider &&
					scoped.model.id === defaultModel.id,
			)
		: undefined;
	const fallbackScopedModel = selectedScopedModel ?? scopedModels[0];

	return {
		model: fallbackScopedModel?.model,
		thinkingLevel: fallbackScopedModel?.thinkingLevel,
	};
}
