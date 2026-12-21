import fs from "fs-extra";
import path from "path";
import { ProjectGraph, ProjectNode, projectPathKey } from "Project/classes/ProjectGraph";
import { checkFileName } from "Project/functions/checkFileName";
import { getIncludeFiles } from "Project/functions/getIncludeFiles";
import { isRojoProjectFile } from "Project/functions/getRojoProject";
import { transformDeclarationFile } from "Project/functions/transformDeclarationFile";
import { ProjectError } from "Shared/errors/ProjectError";
import { assert } from "Shared/util/assert";
import { getRootDirs } from "Shared/util/getRootDirs";
import { isPathDescendantOf } from "Shared/util/isPathDescendantOf";
import ts from "typescript";

export interface ProjectOutputs {
	rojoChanges: Map<string, { before: string | undefined; after: string | undefined }>;
	addSourceFiles: (program: ts.Program) => void;
	clean: () => void;
	files: Map<string, string | undefined>;
	assets: Map<string, { input: string; output: string }>;
}

export function getOutputRoots(project: ProjectNode) {
	const roots = new Set<string>();
	if (project.pathTranslator) {
		roots.add(project.pathTranslator.outDir);
		if (ts.getEmitDeclarations(project.config.options) && project.config.options.declarationDir) {
			roots.add(path.normalize(project.config.options.declarationDir));
		}
	}

	return [...roots];
}

export function validateProjectOutputs(graph: ProjectGraph) {
	const owners = new Map<string, ProjectNode>();
	const buildInfoOwners = new Map<string, ProjectNode>();
	const sources = [...graph.projects.values()].flatMap(project =>
		project.pathTranslator ? getRootDirs(project.config.options) : [],
	);

	for (const project of graph.projects.values()) {
		for (const root of getOutputRoots(project)) {
			for (const source of sources) {
				if (isPathDescendantOf(source, root)) {
					throw new ProjectError(`Output directory "${root}" contains source directory "${source}".`);
				}
			}

			for (const [otherRoot, owner] of owners) {
				if (owner !== project && (isPathDescendantOf(root, otherRoot) || isPathDescendantOf(otherRoot, root))) {
					throw new ProjectError(
						`Projects "${owner.data.tsConfigPath}" and "${project.data.tsConfigPath}" have overlapping output directories. Use separate outDir and declarationDir paths.`,
					);
				}
			}

			owners.set(root, project);
		}

		for (const buildInfoPath of [project.pathTranslator?.buildInfoOutputPath, project.tsBuildInfoPath]) {
			if (!buildInfoPath) {
				continue;
			}
			const key = projectPathKey(buildInfoPath);
			if (buildInfoOwners.has(key)) {
				throw new ProjectError(
					`Multiple projects write "${buildInfoPath}". Set a unique tsBuildInfoFile for each project.`,
				);
			}

			buildInfoOwners.set(key, project);
		}
	}

	for (const [buildInfoPath, project] of buildInfoOwners) {
		for (const [root, owner] of owners) {
			if (owner !== project && isPathDescendantOf(buildInfoPath, projectPathKey(root))) {
				throw new ProjectError(
					`Build info "${buildInfoPath}" is inside another project's output directory "${root}".`,
				);
			}
		}
	}
}

export function getProjectOutputs(project: ProjectNode, graph: ProjectGraph): ProjectOutputs {
	const roots = getOutputRoots(project);
	const files = new Map<string, string | undefined>();
	const assets = new Map<string, { input: string; output: string }>();
	const rojoChanges: ProjectOutputs["rojoChanges"] = new Map();

	const translator = project.pathTranslator;
	assert(translator);

	const addOutput = (output: string, input: string) => {
		const key = projectPathKey(output);
		const previous = files.get(key);
		if (previous !== undefined && previous !== input) {
			throw new ProjectError(`Files "${previous}" and "${input}" both emit to "${output}".`);
		}

		files.set(key, input);
	};

	const addSourceFiles = (program: ts.Program) => {
		// imports can pull sources into the program even when files or exclude omit them
		const config = {
			...project.config,
			fileNames: program
				.getSourceFiles()
				.filter(sourceFile => ts.sourceFileMayBeEmitted(sourceFile, program))
				.map(sourceFile => sourceFile.fileName),
		};
		for (const fileName of config.fileNames) {
			if (fileName.endsWith(".json")) {
				continue;
			}

			addOutput(translator.getOutputPath(fileName), fileName);
			if (project.data.projectOptions.writeTransformedFiles && project.config.options.plugins?.length) {
				addOutput(translator.getOutputTransformedPath(fileName), fileName);
			}

			for (const output of ts.getOutputFileNames(config, fileName, !ts.sys.useCaseSensitiveFileNames)) {
				if (output.endsWith(".d.ts") || output.endsWith(".d.ts.map")) {
					addOutput(output, fileName);
				}
			}
		}
	};

	const excluded = [...graph.projects.values()].flatMap(getOutputRoots);
	excluded.push(...graph.runtimeProjects.map(project => project.data.projectOptions.includePath));

	const buildInfoPaths = new Set(
		[...graph.projects.values()]
			.flatMap(node => [node.pathTranslator?.buildInfoOutputPath, node.tsBuildInfoPath])
			.filter((filePath): filePath is string => filePath !== undefined)
			.map(projectPathKey),
	);

	const deploymentConfigs = new Set<string>();
	for (const { data } of graph.projects.values()) {
		if (data.rojoConfigPath) {
			deploymentConfigs.add(projectPathKey(data.rojoConfigPath));
			deploymentConfigs.add(projectPathKey(fs.realpathSync(data.rojoConfigPath)));
		}
	}

	// either the selected config or the output directory can be reached through a junction
	const deploymentNames = new Set([...deploymentConfigs].map(file => path.basename(file)));
	const isDeploymentOutput = (output: string) => {
		const key = projectPathKey(output);
		return (
			deploymentConfigs.has(key) ||
			(deploymentNames.has(path.basename(key)) &&
				fs.existsSync(output) &&
				deploymentConfigs.has(projectPathKey(fs.realpathSync(output))))
		);
	};

	const walk = (input: string) => {
		if (excluded.some(root => isPathDescendantOf(input, root)) || !fs.existsSync(input)) {
			return;
		}

		if (fs.statSync(input).isDirectory()) {
			if (path.basename(input) === "node_modules" || path.basename(input) === ".git") {
				return;
			}

			for (const name of fs.readdirSync(input)) {
				walk(path.join(input, name));
			}
		} else {
			// a composite root can include deployment configs beside tsconfig, not just source assets
			const isDeploymentConfig = path.dirname(input) === project.data.projectPath && isRojoProjectFile(input);
			if (graph.configPaths.has(input) || buildInfoPaths.has(projectPathKey(input)) || isDeploymentConfig) {
				return;
			}
			if (input.endsWith(".ts") || input.endsWith(".tsx")) {
				if (!ts.isDeclarationFileName(input) || !translator.declaration) {
					return;
				}
			}

			checkFileName(input);

			const output = translator.getOutputPath(input);
			addOutput(output, input);
			// a copied project can introduce other project files that the previous graph could not see
			if (!isRojoProjectFile(output) && !isDeploymentOutput(output)) {
				assets.set(projectPathKey(output), { input, output });
				return;
			}

			const after = fs.readFileSync(input, "utf8");
			try {
				JSON.parse(after);
			} catch (error) {
				throw new ProjectError(`Unable to read Rojo project "${input}": ${String(error)}`);
			}

			const stat = fs.lstatSync(output, { throwIfNoEntry: false });
			if (stat && !stat.isFile()) {
				throw new ProjectError(`Cannot replace "${output}" with a copied Rojo project.`);
			}
			const before = stat && fs.readFileSync(output, "utf8");
			if (before !== after) {
				rojoChanges.set(output, { before, after });
			}
		}
	};

	for (const root of getRootDirs(project.config.options)) {
		walk(root);
	}

	// runtimes can be placed inside an output directory, including at its root
	for (const project of graph.runtimeProjects) {
		for (const { input, output } of getIncludeFiles(project.data.projectOptions)) {
			addOutput(output, input);
		}
	}

	if (translator.buildInfoOutputPath) {
		files.set(projectPathKey(translator.buildInfoOutputPath), undefined);
	}
	if (project.tsBuildInfoPath) {
		files.set(projectPathKey(project.tsBuildInfoPath), undefined);
	}

	// remove stale mounts before resolving imports, but defer ordinary cleanup until emit succeeds
	const oldFiles = new Array<string>();
	const directories = new Array<string>();
	const visit = (directory: string) => {
		if (!fs.existsSync(directory)) {
			return;
		}
		for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
			if (entry.name === ".git") {
				continue;
			}
			const output = path.join(directory, entry.name);
			if (entry.isDirectory()) {
				visit(output);
				directories.push(output);
				continue;
			}

			if (files.has(projectPathKey(output)) || isDeploymentOutput(output)) {
				continue;
			}
			if (!isRojoProjectFile(output)) {
				oldFiles.push(output);
			} else if (entry.isFile() && isPathDescendantOf(output, translator.outDir)) {
				rojoChanges.set(output, { before: fs.readFileSync(output, "utf8"), after: undefined });
			}
		}
	};
	for (const root of roots) {
		visit(root);
	}

	const clean = () => {
		for (const file of oldFiles) {
			if (!files.has(projectPathKey(file))) {
				fs.removeSync(file);
			}
		}
		for (const directory of directories) {
			if (fs.existsSync(directory) && fs.readdirSync(directory).length === 0) {
				fs.rmdirSync(directory);
			}
		}
	};

	return { files, assets, rojoChanges, addSourceFiles, clean };
}

export function syncProjectOutputs(outputs: ProjectOutputs, writeOnlyChanged: boolean, program: ts.Program) {
	for (const { output, input } of outputs.assets.values()) {
		if (ts.isDeclarationFileName(input)) {
			const contents = transformDeclarationFile(program, input);
			if (!writeOnlyChanged || !fs.existsSync(output) || fs.readFileSync(output, "utf8") !== contents) {
				fs.outputFileSync(output, contents);
			}
			continue;
		}

		if (writeOnlyChanged && fs.existsSync(output) && fs.readFileSync(output).equals(fs.readFileSync(input))) {
			continue;
		}

		fs.copySync(input, output);
	}

	outputs.clean();
}
