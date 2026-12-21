import { PathTranslator } from "@roblox-ts/path-translator";
import fs from "fs-extra";
import path from "path";
import { createProjectData } from "Project/functions/createProjectData";
import { getParsedCommandLine } from "Project/functions/getParsedCommandLine";
import { getRojoProject } from "Project/functions/getRojoProject";
import { parseProjectConfig } from "Project/functions/parseProjectConfig";
import { DEFAULT_PROJECT_OPTIONS, ProjectType } from "Shared/constants";
import { DiagnosticError } from "Shared/errors/DiagnosticError";
import { ProjectError } from "Shared/errors/ProjectError";
import { ProjectData, ProjectOptions } from "Shared/types";
import { assert } from "Shared/util/assert";
import { createTextDiagnostic } from "Shared/util/createTextDiagnostic";
import { findAncestorDir } from "Shared/util/findAncestorDir";
import { getCanonicalFileName } from "Shared/util/getCanonicalFileName";
import { getRootDirs } from "Shared/util/getRootDirs";
import { isPathDescendantOf } from "Shared/util/isPathDescendantOf";
import ts from "typescript";

export function projectPathKey(filePath: string) {
	return getCanonicalFileName(path.normalize(filePath));
}

export interface ProjectNode {
	data: ProjectData;
	config: ts.ParsedCommandLine;
	dependencies: Array<string>;
	pathTranslator: PathTranslator | undefined;
	tsBuildInfoPath: string | undefined;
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

// resolve junctions even when the output or input has not been created yet
export function resolveProjectPath(filePath: string): string {
	const parent = path.dirname(filePath);
	if (parent === filePath || fs.existsSync(filePath)) {
		return projectPathKey(fs.realpathSync(filePath));
	}
	return path.join(resolveProjectPath(parent), projectPathKey(path.basename(filePath)));
}

function isPackageProject({ data }: Pick<ProjectNode, "data">) {
	return (
		data.projectOptions.type === ProjectType.Package || (data.projectOptions.type === undefined && data.isPackage)
	);
}

// Rojo follows links during discovery, before output cleanup can remove them
function checkOutputLinks(directory: string) {
	for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
		if (entry.name === ".git") {
			continue;
		}

		const file = path.join(directory, entry.name);
		if (entry.isSymbolicLink()) {
			throw new ProjectError(
				`Remove the symbolic link or junction "${file}" from the compiler output (outDir or declarationDir) before building.`,
			);
		}
		if (entry.isDirectory()) {
			checkOutputLinks(file);
		}
	}
}

export class ProjectGraph {
	public readonly projects = new Map<string, ProjectNode>();
	public readonly configPaths: Set<string>;
	public readonly root: ProjectNode;
	public readonly runtimeProjects: ReadonlyArray<ProjectNode>;

	private readonly sharedDeployment: boolean;

	constructor(tsConfigPath: string, overrides: Partial<ProjectOptions>, configPaths = new Set<string>()) {
		this.configPaths = configPaths;

		const explicitOptions: Partial<ProjectOptions> = {};
		for (const key of Object.keys(DEFAULT_PROJECT_OPTIONS) as Array<keyof ProjectOptions>) {
			if (overrides[key] !== undefined) {
				Object.assign(explicitOptions, { [key]: overrides[key] });
			}
		}

		const configs = new Map<string, ts.ParsedCommandLine>();
		const tsBuildInfoPaths = new Map<string, string>();
		const host = ts.createSolutionBuilderHost();
		host.getParsedCommandLine = configPath => {
			this.configPaths.add(path.normalize(configPath));

			const config = parseProjectConfig(configPath);
			const tsBuildInfoPath = ts.getTsBuildInfoEmitOutputFilePath(config.options);
			if (tsBuildInfoPath !== undefined) {
				tsBuildInfoPaths.set(projectPathKey(configPath), path.normalize(tsBuildInfoPath));
				const basePath = tsBuildInfoPath.endsWith(".tsbuildinfo")
					? tsBuildInfoPath.slice(0, -".tsbuildinfo".length)
					: tsBuildInfoPath;
				// tsc and rbxtsc use different source hashes and must not overwrite each other's cache
				config.options.tsBuildInfoFile = `${basePath}.rbxtsc.tsbuildinfo`;
			}
			configs.set(projectPathKey(configPath), config);

			const configFile = config.options.configFile;
			assert(configFile);
			for (const extendedPath of configFile.extendedSourceFiles ?? []) {
				this.configPaths.add(path.normalize(extendedPath));
			}

			return config;
		};

		// reuse TypeScript's config resolution, deduplication, and cycle diagnostics without its JavaScript emitter
		const order = ts.createSolutionBuilder(host, [tsConfigPath], {}).getBuildOrder();
		if (ts.isCircularBuildOrder(order)) {
			throw new DiagnosticError(order.circularDiagnostics);
		}

		const rootConfig = configs.get(projectPathKey(tsConfigPath));
		assert(rootConfig);

		const rootOptions = { ...DEFAULT_PROJECT_OPTIONS, ...rootConfig.raw.rbxts, ...explicitOptions };
		const rootData = createProjectData(tsConfigPath, rootOptions);
		this.sharedDeployment =
			!ts.isSolutionConfig(rootConfig) ||
			Boolean(rootOptions.rojo || (!rootData.isPackage && rootData.rojoConfigPath));

		const inheritedOptions: Partial<ProjectOptions> = { ...rootConfig.raw.rbxts };
		const referenceOverrides = { ...explicitOptions };
		if (!this.sharedDeployment) {
			// a grouping config has no deployment of its own to impose on independent games and packages
			for (const key of ["type", "rojo", "includePath"] as const) {
				delete inheritedOptions[key];
				delete referenceOverrides[key];
			}
		}

		for (const configPath of order) {
			const key = projectPathKey(configPath);
			const config = configs.get(key);
			assert(config);

			let data = rootData;
			if (key !== projectPathKey(tsConfigPath)) {
				const options = {
					...DEFAULT_PROJECT_OPTIONS,
					...inheritedOptions,
					...config.raw.rbxts,
					...referenceOverrides,
				};
				if (this.sharedDeployment) {
					options.noInclude = true;
					options.includePath = rootData.projectOptions.includePath;
					options.rojo = config.raw.rbxts.rojo;
				}
				data = createProjectData(configPath, options);
				// packages resolve the runtime through their consumer, so only games and models join the root's Rojo tree
				if (this.sharedDeployment && !config.raw.rbxts.rojo && !isPackageProject({ data })) {
					data.rojoConfigPath = rootData.rojoConfigPath;
				}
			}

			let pathTranslator: PathTranslator | undefined;
			if (!ts.isSolutionConfig(config)) {
				getParsedCommandLine(data, config);

				const rootDir = findAncestorDir([
					ts.getCommonSourceDirectoryOfConfig(config, !ts.sys.useCaseSensitiveFileNames),
					...getRootDirs(config.options),
				]);
				assert(config.options.outDir);

				const buildInfoPath = ts.getTsBuildInfoEmitOutputFilePath(config.options);

				pathTranslator = new PathTranslator(
					rootDir,
					path.normalize(config.options.outDir),
					buildInfoPath && path.normalize(buildInfoPath),
					ts.getEmitDeclarations(config.options),
					data.projectOptions.luau,
				);
			} else if (key !== projectPathKey(tsConfigPath) || !this.sharedDeployment) {
				// editor solutions may sit beside a package Rojo file unrelated to their test games
				data.rojoConfigPath = undefined;
			}

			this.projects.set(key, {
				data,
				config,
				pathTranslator,
				tsBuildInfoPath: tsBuildInfoPaths.get(key),
				dependencies: (config.projectReferences ?? []).map(ref =>
					projectPathKey(ts.resolveProjectReferencePath(ref)),
				),
			});
		}

		const root = this.projects.get(projectPathKey(tsConfigPath));
		assert(root);
		this.root = root;
		this.runtimeProjects = this.sharedDeployment
			? [root]
			: [...this.projects.values()].filter(project => project.pathTranslator !== undefined);

		this.validateReferences();
		for (const project of this.projects.values()) {
			for (const directory of getOutputRoots(project)) {
				if (fs.existsSync(directory)) {
					checkOutputLinks(directory);
				}
			}
		}

		this.validateDeploymentPaths();
		this.mapReferencePaths();
		this.refreshRojoProjects();
	}

	private validateDeploymentPaths() {
		const outputs = [...this.projects.values()].flatMap(getOutputRoots).map(resolveProjectPath);
		const validate = (file: string, option: string) => {
			const resolved = resolveProjectPath(file);
			if (outputs.some(root => isPathDescendantOf(resolved, root))) {
				throw new ProjectError(
					`Move ${option} "${file}" outside all compiler output directories (outDir and declarationDir).`,
				);
			}
		};

		for (const { data } of this.projects.values()) {
			if (data.rojoConfigPath) {
				validate(data.rojoConfigPath, "the selected Rojo project");
			}
		}

		for (const project of this.runtimeProjects) {
			const { noInclude, includePath } = project.data.projectOptions;
			if (noInclude && !isPackageProject(project)) {
				validate(includePath, "the --noInclude runtime folder (includePath)");
			}
		}
	}

	public refreshRojoProjects() {
		const rojoProjects = new Map<string, ReturnType<typeof getRojoProject>>();
		for (const { data } of this.projects.values()) {
			if (!data.rojoConfigPath) {
				continue;
			}
			// retain newly selected paths even when the project file has not been created yet
			this.configPaths.add(data.rojoConfigPath);
			const key = projectPathKey(data.rojoConfigPath);
			let rojo = rojoProjects.get(key);
			if (!rojo) {
				rojo = getRojoProject(data.rojoConfigPath, this.configPaths);
				rojoProjects.set(key, rojo);
			}
			Object.assign(data, rojo);
		}
		this.validateReferenceRojoPaths();
	}

	private validateReferenceRojoPaths() {
		for (const project of this.projects.values()) {
			if (!project.pathTranslator && !(this.sharedDeployment && project === this.root)) {
				continue;
			}

			const references = new Set<string>();
			const visited = new Set<string>();
			const visit = (key: string) => {
				if (visited.has(key)) {
					return;
				}
				visited.add(key);

				const reference = this.projects.get(key);
				assert(reference);
				if (reference.pathTranslator) {
					references.add(key);
				}

				// packages inherit their consumer's runtime, so their dependencies must be checked too
				for (const dependency of reference.dependencies) {
					visit(dependency);
				}
			};
			for (const key of project.dependencies) {
				visit(key);
			}

			for (const key of references) {
				const reference = this.projects.get(key);
				assert(reference);
				assert(reference.pathTranslator);
				const owner = reference.data.rojoResolver;
				const consumer = project.data.rojoResolver;
				const referenceIsPackage = isPackageProject(reference);
				if (!owner || (!reference.config.raw.rbxts.rojo && referenceIsPackage)) {
					continue;
				}

				const sameRuntime =
					projectPathKey(reference.data.projectOptions.includePath) ===
					projectPathKey(project.data.projectOptions.includePath);
				if (owner === consumer && (referenceIsPackage || sameRuntime)) {
					continue;
				}

				assert(reference.data.projectReferencePaths);
				const paths = new Set<string>();
				for (const fileName of reference.config.fileNames) {
					if (
						ts.isDeclarationFileName(fileName) &&
						!isPathDescendantOf(fileName, reference.pathTranslator.rootDir)
					) {
						continue;
					}
					paths.add(reference.pathTranslator.getImportPath(fileName));
				}

				// a solution can group unrelated test games that this consumer does not deploy
				if (
					!project.dependencies.includes(key) &&
					![...paths].some(filePath => consumer?.getRbxPathFromFilePath(filePath))
				) {
					continue;
				}

				for (const filePath of reference.data.projectReferencePaths.values()) {
					paths.add(filePath);
				}
				paths.add(path.join(reference.data.projectOptions.includePath, "RuntimeLib.lua"));

				for (const filePath of paths) {
					const ownerPath = owner.getRbxPathFromFilePath(filePath);
					const consumerPath = consumer?.getRbxPathFromFilePath(filePath);
					if (JSON.stringify(ownerPath) !== JSON.stringify(consumerPath)) {
						if (isPackageProject(project) && !project.config.raw.rbxts.rojo && !referenceIsPackage) {
							throw new DiagnosticError([
								createTextDiagnostic(
									`Package project "${project.data.tsConfigPath}" references non-package project "${reference.data.tsConfigPath}". Set rbxts.rojo on the package or compile the reference as a package.`,
								),
							]);
						}
						throw new DiagnosticError([
							createTextDiagnostic(
								`Project "${project.data.tsConfigPath}" must mount "${filePath}" at the same Roblox path as "${reference.data.rojoConfigPath}" (${ownerPath?.join(".") ?? "unmapped"}). Referenced projects with their own rbxts.rojo require consistent module and runtime mounts.`,
							),
						]);
					}
				}

				if (!referenceIsPackage && !sameRuntime && !isPackageProject(project)) {
					throw new DiagnosticError([
						createTextDiagnostic(
							`Project "${project.data.tsConfigPath}" and referenced project "${reference.data.tsConfigPath}" must use the same runtime folder. Compile reusable libraries as packages to share them between independent deployments.`,
						),
					]);
				}
			}
		}
	}

	private validateReferences() {
		for (const project of this.projects.values()) {
			for (const dependency of project.dependencies) {
				const target = this.projects.get(dependency);
				assert(target);
				if (!target.pathTranslator) {
					continue;
				}

				const { options } = target.config;
				if (!options.composite) {
					throw new DiagnosticError([
						ts.createCompilerDiagnostic(
							ts.Diagnostics.Referenced_project_0_must_have_setting_composite_Colon_true,
							target.data.tsConfigPath,
						),
					]);
				}

				if (options.noEmit || options.declaration === false) {
					throw new DiagnosticError([
						ts.createCompilerDiagnostic(
							ts.Diagnostics.Referenced_project_0_may_not_disable_emit,
							target.data.tsConfigPath,
						),
					]);
				}
			}
		}
	}

	private mapReferencePaths() {
		for (const project of this.projects.values()) {
			const paths = new Map<string, string>();
			const visited = new Set<string>();

			const visit = (key: string) => {
				if (visited.has(key)) {
					return;
				}
				visited.add(key);

				const reference = this.projects.get(key);
				assert(reference);

				for (const dependency of reference.dependencies) {
					visit(dependency);
				}

				const translator = reference.pathTranslator;
				if (!translator) {
					return;
				}

				for (const fileName of reference.config.fileNames) {
					if (ts.isDeclarationFileName(fileName) && !isPathDescendantOf(fileName, translator.rootDir)) {
						continue;
					}

					const outputPath = translator.getImportPath(fileName);
					paths.set(projectPathKey(fileName), outputPath);

					if (!ts.isDeclarationFileName(fileName) && !fileName.endsWith(".json")) {
						const declarationPath = ts.getOutputDeclarationFileName(
							fileName,
							reference.config,
							!ts.sys.useCaseSensitiveFileNames,
						);
						paths.set(projectPathKey(declarationPath), outputPath);
					}
				}
			};

			for (const dependency of project.dependencies) {
				visit(dependency);
			}

			project.data.projectReferencePaths = paths;
		}
	}
}
