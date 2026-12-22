import path from "path";
import { ProjectError } from "Shared/errors/ProjectError";
import { TransformerPluginConfig } from "Shared/types";
import ts from "typescript";

export function getPluginConfigs(tsConfigPath: string) {
	const configFile = ts.readConfigFile(tsConfigPath, ts.sys.readFile);
	if (configFile.error) {
		throw new ProjectError(configFile.error.messageText.toString());
	}

	const parsed = ts.parseJsonConfigFileContent(
		configFile.config,
		ts.sys,
		path.dirname(tsConfigPath),
		undefined,
		tsConfigPath,
	);
	const pluginConfigs = new Array<TransformerPluginConfig>();
	const plugins = parsed.options.plugins as Array<TransformerPluginConfig> | undefined;
	if (plugins && Array.isArray(plugins)) {
		for (const pluginConfig of plugins) {
			if (pluginConfig.transform && typeof pluginConfig.transform === "string") {
				pluginConfigs.push(pluginConfig);
			}
		}
	}

	return pluginConfigs;
}
