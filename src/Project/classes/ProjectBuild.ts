import fs from "fs-extra";
import path from "path";
import { getOutputRoots, ProjectGraph, ProjectNode, projectPathKey } from "Project/classes/ProjectGraph";
import { compileFiles } from "Project/functions/compileFiles";
import { copyInclude } from "Project/functions/copyInclude";
import { createPathTranslator } from "Project/functions/createPathTranslator";
import { createProgramFactory } from "Project/functions/createProgramFactory";
import { getChangedSourceFiles } from "Project/functions/getChangedSourceFiles";
import { getProjectOutputs, syncProjectOutputs, validateProjectOutputs } from "Project/functions/getProjectOutputs";
import { isRojoProjectFile } from "Project/functions/getRojoProject";
import { createReadBuildProgramHost } from "Project/util/createReadBuildProgramHost";
import { LogService } from "Shared/classes/LogService";
import { DiagnosticError } from "Shared/errors/DiagnosticError";
import { ProjectOptions } from "Shared/types";
import { assert } from "Shared/util/assert";
import { getRootDirs } from "Shared/util/getRootDirs";
import { hasErrors } from "Shared/util/hasErrors";
import { isPathDescendantOf } from "Shared/util/isPathDescendantOf";
import ts from "typescript";

interface ProjectBuildState {
	project: ProjectNode;
	signature: string;
	inputs: Set<string>;
	diagnostics: ReadonlyArray<ts.Diagnostic>;
	dirty: boolean;
	blocked: boolean;
	builder?: ts.EmitAndSemanticDiagnosticsBuilderProgram;
}

export class ProjectBuild {
	public graph: ProjectGraph;

	private states = new Map<string, ProjectBuildState>();
	private configPaths = new Set<string>();
	private restoredConfigs = new Map<string, string | undefined>();

	constructor(
		private readonly tsConfigPath: string,
		private readonly overrides: Partial<ProjectOptions> = {},
	) {
		this.tsConfigPath = path.resolve(tsConfigPath);
		this.graph = new ProjectGraph(this.tsConfigPath, overrides, this.configPaths);

		this.refresh(this.graph);
	}

	private refresh(graph?: ProjectGraph) {
		if (!graph) {
			const configPaths = new Set<string>();
			try {
				graph = new ProjectGraph(this.tsConfigPath, this.overrides, configPaths);
			} finally {
				// failed config locations must stay watched so creating or repairing them can recover the graph
				for (const configPath of configPaths) {
					this.configPaths.add(configPath);
				}
			}
		}

		validateProjectOutputs(graph);

		const states = new Map<string, ProjectBuildState>();
		for (const [key, project] of graph.projects) {
			assert(project.data.projectReferencePaths);
			const signature = JSON.stringify({
				options: { ...project.config.options, configFile: undefined },
				files: project.config.fileNames,
				references: project.dependencies,
				projectOptions: project.data.projectOptions,
				paths: Array.from(project.data.projectReferencePaths),
			});

			const previous = this.states.get(key);
			if (previous?.signature === signature) {
				project.data.transformerWatcher = previous.project.data.transformerWatcher;
				states.set(key, { ...previous, project });
			} else {
				previous?.project.data.transformerWatcher?.service.dispose();

				states.set(key, {
					project,
					signature,
					inputs: new Set(),
					diagnostics: [],
					dirty: true,
					blocked: false,
				});
			}
		}

		for (const [key, state] of this.states) {
			if (!states.has(key)) {
				state.project.data.transformerWatcher?.service.dispose();
			}
		}

		this.graph = graph;
		this.states = states;
		this.configPaths = graph.configPaths;
	}

	public getWatchPaths() {
		const paths = new Set(this.configPaths);
		const roots = [...this.states.values()].flatMap(state =>
			state.project.pathTranslator ? getRootDirs(state.project.config.options) : [],
		);
		for (const root of roots) {
			paths.add(root);
		}

		for (const state of this.states.values()) {
			for (const configPath of state.project.data.rojoConfigFiles?.keys() ?? []) {
				paths.add(configPath);
			}
			for (const directory of state.project.data.rojoConfigDirectories ?? []) {
				paths.add(directory);
			}

			for (const input of state.inputs) {
				if (
					this.isOutputPath(input) ||
					roots.some(root => isPathDescendantOf(input, projectPathKey(root))) ||
					input.split(path.sep).some(part => part === "node_modules" || part === ".git")
				) {
					continue;
				}
				paths.add(input);
			}
		}

		return [...paths];
	}

	public isConfigPath(filePath: string) {
		const key = projectPathKey(filePath);
		if ([...this.configPaths].some(configPath => projectPathKey(configPath) === key)) {
			return true;
		}
		for (const { data } of this.graph.projects.values()) {
			if ([...(data.rojoConfigFiles?.keys() ?? [])].some(configPath => projectPathKey(configPath) === key)) {
				return true;
			}
		}
		return isRojoProjectFile(filePath) && this.isRojoConfigDirectory(path.dirname(filePath));
	}

	public isRojoConfigDirectory(directory: string) {
		const key = projectPathKey(directory);
		return [...this.graph.projects.values()].some(({ data }) =>
			data.rojoConfigDirectories?.some(root => isPathDescendantOf(key, projectPathKey(root))),
		);
	}

	public isSourceInputPath(filePath: string) {
		return [...this.states.values()].some(
			state =>
				state.inputs.has(projectPathKey(filePath)) ||
				(state.project.pathTranslator &&
					getRootDirs(state.project.config.options).some(root => isPathDescendantOf(filePath, root))),
		);
	}

	public isOutputPath(filePath: string) {
		const key = projectPathKey(filePath);
		if (
			this.graph.runtimeProjects.some(project =>
				isPathDescendantOf(key, projectPathKey(project.data.projectOptions.includePath)),
			)
		) {
			return true;
		}

		for (const project of this.graph.projects.values()) {
			if (
				[project.pathTranslator?.buildInfoOutputPath, project.tsBuildInfoPath].some(
					buildInfoPath => buildInfoPath && key === projectPathKey(buildInfoPath),
				)
			) {
				return true;
			}

			if (getOutputRoots(project).some(root => isPathDescendantOf(key, projectPathKey(root)))) {
				return true;
			}
		}

		return false;
	}

	// a failed build can restore the previous copy and trigger its own watcher
	public isRestoredConfig(file: string) {
		const key = projectPathKey(file);
		return this.restoredConfigs.has(key) && this.restoredConfigs.get(key) === ts.sys.readFile(file);
	}

	public build(changedFiles?: ReadonlyArray<string>, referencesOnly = false): ts.EmitResult {
		this.restoredConfigs.clear();

		// removed configs must be recognized before refreshing the dependency list
		const rojoChanged = changedFiles?.some(file => this.isConfigPath(file) || this.isRojoConfigDirectory(file));
		this.refresh();

		const configChanged =
			rojoChanged ||
			changedFiles?.some(file =>
				[...this.graph.configPaths].some(config => projectPathKey(config) === projectPathKey(file)),
			);

		for (const state of this.states.values()) {
			const roots = state.project.pathTranslator ? getRootDirs(state.project.config.options) : [];
			if (
				!changedFiles ||
				configChanged ||
				changedFiles.some(
					file =>
						state.inputs.has(projectPathKey(file)) || roots.some(root => isPathDescendantOf(file, root)),
				)
			) {
				state.dirty = true;
			}
		}

		// the graph is in dependency order, so dirty prerequisites propagate before their consumers are visited
		for (const state of this.states.values()) {
			if (
				state.project.dependencies.some(key => {
					const dependency = this.states.get(key);
					assert(dependency);
					return dependency.dirty;
				})
			) {
				state.dirty = true;
			}
		}

		const emittedFiles = new Array<string>();
		for (const project of this.graph.runtimeProjects) {
			copyInclude(project.data);
		}

		for (const state of this.states.values()) {
			if (referencesOnly && state.project === this.graph.root) {
				continue;
			}

			state.blocked = state.project.dependencies.some(key => {
				const dependency = this.states.get(key);
				assert(dependency);
				return dependency.blocked || hasErrors(dependency.diagnostics);
			});
			if (state.blocked || !state.dirty) {
				continue;
			}

			try {
				const result = this.buildProject(state);
				state.diagnostics = result.diagnostics;
				if (!result.emitSkipped) {
					state.dirty = false;
				}

				emittedFiles.push(...(result.emittedFiles ?? []));
			} catch (error) {
				if (!(error instanceof DiagnosticError)) {
					throw error;
				}

				state.diagnostics = error.diagnostics;
			}
		}

		const diagnostics = [...this.states.values()].flatMap(state => [...state.diagnostics]);

		return {
			emitSkipped: hasErrors(diagnostics),
			diagnostics: ts.sortAndDeduplicateDiagnostics(diagnostics),
			emittedFiles,
		};
	}

	private buildProject(state: ProjectBuildState): ts.EmitResult {
		const { data, config } = state.project;
		if (!state.project.pathTranslator) {
			return { emitSkipped: false, diagnostics: [] };
		}

		LogService.writeLineIfVerbose(`Building project: ${data.tsConfigPath}`);

		const createProgram = createProgramFactory(data, config.options, config.projectReferences);
		let previous = state.builder;
		const createBuilder = () => createProgram(config.fileNames, config.options, undefined, previous);

		// with rootDirs, resolve imported sources before deciding where to stage assets and Rojo projects
		let builder: ts.EmitAndSemanticDiagnosticsBuilderProgram | undefined;
		let inputsChanged = false;
		if (!config.options.rootDir) {
			previous ??= ts.readBuilderProgram(config.options, createReadBuildProgramHost());
			builder = createBuilder();
			const program = builder.getProgram();

			// TypeScript reports sources on different drives before we can compute a common ancestor
			const diagnostics = program.getOptionsDiagnostics();
			if (hasErrors(diagnostics)) {
				return { emitSkipped: true, diagnostics };
			}

			// external JSON is mounted directly and must not move the compiled modules
			const fileNames = program
				.getSourceFiles()
				.filter(file => !ts.isJsonSourceFile(file) && ts.sourceFileMayBeEmitted(file, program))
				.map(file => file.fileName);
			const sourceDir = ts.getCommonSourceDirectoryOfConfig(
				{ ...config, fileNames },
				!ts.sys.useCaseSensitiveFileNames,
			);
			state.project.pathTranslator = createPathTranslator(builder, data, sourceDir);

			// a path in the previous layout can belong to a different source after an import is added or removed
			const files = builder.state.fileInfos;
			const oldFiles = previous?.state.fileInfos;
			inputsChanged =
				oldFiles !== undefined &&
				(files.size !== oldFiles.size || [...files.keys()].some(file => !oldFiles.has(file)));
		}

		const outputs = getProjectOutputs(state.project, this.graph);
		const applyChanges = (version: "before" | "after") => {
			for (const [file, change] of outputs.rojoChanges) {
				const contents = change[version];
				if (contents === undefined) {
					fs.rmSync(file, { force: true });
				} else {
					fs.outputFileSync(file, contents);
				}
			}
			if (outputs.rojoChanges.size > 0) {
				this.graph.refreshRojoProjects();
			}
		};

		let committed = false;
		try {
			// the resolver reads from disk and the builder includes the resolved configs in source hashes
			applyChanges("after");

			if (!builder || outputs.rojoChanges.size > 0) {
				builder = createBuilder();
			}
			const program = builder.getProgram();
			outputs.addSourceFiles(program);

			state.inputs = new Set(program.getSourceFiles().map(file => projectPathKey(file.fileName)));

			const sourceFiles = new Set(getChangedSourceFiles(builder));
			for (const [output, input] of outputs.files) {
				if (input && !outputs.assets.has(output) && (inputsChanged || !fs.existsSync(output))) {
					const source = program.getSourceFile(input);
					if (source && !source.isDeclarationFile && !ts.isJsonSourceFile(source)) {
						sourceFiles.add(source);
					}
				}
			}

			// compileFiles checks the rebound plugin output, which can differ from the original TypeScript
			const result = compileFiles(program, data, state.project.pathTranslator, [...sourceFiles]);
			if (!result.emitSkipped) {
				syncProjectOutputs(outputs, data.projectOptions.writeOnlyChanged, program);
				state.builder = builder;
				committed = true;
			}
			return result;
		} finally {
			if (!committed && outputs.rojoChanges.size > 0) {
				applyChanges("before");
				for (const [file, { before }] of outputs.rojoChanges) {
					this.restoredConfigs.set(projectPathKey(file), before);
				}
			}
		}
	}

	public close() {
		for (const state of this.states.values()) {
			state.project.data.transformerWatcher?.service.dispose();
			state.builder = undefined;
		}
	}
}
