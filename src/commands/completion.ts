import type { Command } from "commander";
import { CLIError } from "../core/errors.js";
import { printSummary } from "../core/ui/progress.js";

/**
 * Shell completion scripts, generated from the live Commander program so
 * they never drift from the command surface. Three levels of nesting (noun →
 * verb → sub-verb, e.g. `task notification add`); every name and alias is
 * offered and matched, so `of t c` completes like `of task complete`.
 */

interface CommandNode {
	name: string;
	aliases: string[];
	description: string;
	children: CommandNode[];
}

function toTree(cmd: Command, depth = 0): CommandNode[] {
	return cmd.commands.map((sub) => ({
		name: sub.name(),
		aliases: sub.aliases(),
		description: sub.description(),
		children: depth < 2 ? toTree(sub, depth + 1) : [],
	}));
}

/** Every spelling of a command: its name plus aliases. */
function spellings(node: CommandNode): string[] {
	return [node.name, ...node.aliases];
}

/** Bash/zsh `if` that runs `body` when the two shell words spell `noun` and `verb`. */
function ifWords(words: string[], nodes: CommandNode[], body: string): string {
	const test = nodes.map((n, i) =>
		spellings(n)
			.map((s) => `${words[i]} == "${s}"`)
			.join(" || "),
	);
	return `\t\t\tif [[ ${test.map((t) => `( ${t} )`).join(" && ")} ]]; then\n\t\t\t\t${body}\n\t\t\tfi`;
}

/** Sanitize a command name for use in a shell variable name. */
function varName(...parts: string[]): string {
	return parts.join("_").replace(/[^a-zA-Z0-9_]/g, "_");
}

/** Strip characters that would break single-quoted shell strings. */
function escapeDescription(desc: string): string {
	return desc.replace(/['\\]/g, "");
}

/** zsh `_describe` entries — one `'spelling:description'` line per spelling of each node. */
function describeItems(nodes: CommandNode[]): string[] {
	return nodes.flatMap((n) =>
		spellings(n).map((s) => `\t\t'${s}:${escapeDescription(n.description)}'`),
	);
}

/**
 * Visits each noun with verbs, then each of its verbs with sub-verbs, naming that level's shell
 * variable. `onNoun` returns `[declaration, case body]`, `onVerb` returns `[declaration, block]`.
 */
function walk(
	tree: CommandNode[],
	suffix: string,
	onNoun: (noun: CommandNode, v: string) => [string, string],
	onVerb: (noun: CommandNode, verb: CommandNode, v: string) => [string, string],
) {
	const vars: string[] = [];
	const cases: string[] = [];
	const nested: string[] = [];
	for (const noun of tree.filter((n) => n.children.length > 0)) {
		const [decl, body] = onNoun(noun, varName(noun.name, suffix));
		vars.push(decl);
		cases.push(`\t\t\t\t${spellings(noun).join("|")}) ${body} ;;`);
		for (const verb of noun.children.filter((c) => c.children.length > 0)) {
			const [decl, block] = onVerb(noun, verb, varName(noun.name, verb.name, suffix));
			vars.push(decl);
			nested.push(block);
		}
	}
	return { vars, cases, nested };
}

function generateBash(tree: CommandNode[]): string {
	const nouns = tree.flatMap(spellings).join(" ");
	const list = (v: string, node: CommandNode) =>
		`\tlocal ${v}="${node.children.flatMap(spellings).join(" ")}"`;
	const reply = (v: string) => `COMPREPLY=( $(compgen -W "\${${v}}" -- "\${cur}") )`;
	const words = ['"${words[1]}"', '"${words[2]}"'];
	const { vars, cases, nested } = walk(
		tree,
		"verbs",
		(noun, v) => [list(v, noun), reply(v)],
		(noun, verb, v) => [list(v, verb), ifWords(words, [noun, verb], reply(v))],
	);

	return [
		"# bash completion for of (omnifocus-cli)",
		"_of_completion() {",
		"\tlocal cur prev words cword",
		"\t_init_completion || return",
		"",
		`\tlocal nouns="${nouns}"`,
		...vars,
		"",
		'\tcase "${cword}" in',
		'\t\t1) COMPREPLY=( $(compgen -W "${nouns}" -- "${cur}") ) ;;',
		"\t\t2)",
		'\t\t\tcase "${prev}" in',
		...cases,
		"\t\t\tesac",
		"\t\t\t;;",
		"\t\t3)",
		...nested,
		"\t\t\t;;",
		"\tesac",
		"}",
		"complete -F _of_completion of",
	].join("\n");
}

function generateZsh(tree: CommandNode[]): string {
	const array = (v: string, node: CommandNode) =>
		`\tlocal -a ${v}\n\t${v}=(\n${describeItems(node.children).join("\n")}\n\t)`;
	const describe = (v: string) => `_describe 'subcommand' ${v}`;
	const words = ['"$words[2]"', '"$words[3]"'];
	const { vars, cases, nested } = walk(
		tree,
		"cmds",
		(noun, v) => [array(v, noun), describe(v)],
		(noun, verb, v) => [array(v, verb), ifWords(words, [noun, verb], describe(v))],
	);

	return [
		"#compdef of",
		"# zsh completion for of (omnifocus-cli)",
		"",
		"_of() {",
		"\tlocal -a nouns",
		"\tnouns=(",
		...describeItems(tree),
		"\t)",
		"",
		...vars,
		"",
		"\t_arguments -C '1:noun:->noun' '2:verb:->verb' '*::args:->args'",
		"",
		'\tcase "$state" in',
		"\t\tnoun)   _describe 'command' nouns ;;",
		"\t\tverb)",
		'\t\t\tcase "$words[2]" in',
		...cases,
		"\t\t\tesac",
		"\t\t\t;;",
		"\t\targs)",
		...nested,
		"\t\t\t;;",
		"\tesac",
		"}",
		"",
		'_of "$@"',
	].join("\n");
}

function generateFish(tree: CommandNode[]): string {
	const lines: string[] = [
		"# fish completion for of (omnifocus-cli)",
		"",
		"# Disable file completions",
		"complete -c of -f",
		"",
	];

	const nestedFunctions: string[] = [];
	const nestedRules: string[] = [];

	for (const noun of tree) {
		for (const verb of noun.children) {
			if (verb.children.length === 0) continue;
			const fn = `__of_seen_${varName(noun.name, verb.name)}`;
			nestedFunctions.push(
				`# Detect exact nested context: of ${noun.name} ${verb.name} <verb>`,
				`function ${fn}`,
				"    set -l cmd (commandline -opc)",
				`    test (count $cmd) -ge 3; and contains -- "$cmd[2]" ${spellings(noun).join(" ")}; and contains -- "$cmd[3]" ${spellings(verb).join(" ")}`,
				"end",
				"",
			);
			for (const sub of verb.children) {
				for (const spelling of spellings(sub)) {
					nestedRules.push(
						`complete -c of -n '${fn}' -a ${spelling} -d '${escapeDescription(sub.description)}'`,
					);
				}
			}
		}
	}

	lines.push(...nestedFunctions);
	lines.push("# Top-level commands");
	for (const noun of tree) {
		for (const spelling of spellings(noun)) {
			lines.push(
				`complete -c of -n __fish_use_subcommand -a ${spelling} -d '${escapeDescription(noun.description)}'`,
			);
		}
	}

	for (const noun of tree) {
		if (noun.children.length === 0) continue;
		lines.push("", `# ${noun.name} subcommands`);
		for (const verb of noun.children) {
			for (const spelling of spellings(verb)) {
				lines.push(
					`complete -c of -n '__fish_seen_subcommand_from ${spellings(noun).join(" ")}' -a ${spelling} -d '${escapeDescription(verb.description)}'`,
				);
			}
		}
	}

	if (nestedRules.length > 0) {
		lines.push("", "# nested subcommands");
		lines.push(...nestedRules);
	}

	lines.push(
		"",
		"# Global options",
		"complete -c of -l json -d 'Output in JSON format'",
		"complete -c of -l help -d 'Show help'",
		"complete -c of -s V -l version -d 'Show version'",
	);

	return lines.join("\n");
}

const GENERATORS: Record<string, (tree: CommandNode[]) => string> = {
	bash: generateBash,
	zsh: generateZsh,
	fish: generateFish,
};

/**
 * Generate the completion script for a shell from the assembled program.
 * @throws CLIError for unsupported shells.
 */
export function generateCompletionScript(program: Command, shell: string): string {
	const generator = GENERATORS[shell];
	if (!generator) {
		throw new CLIError(`Unknown shell: ${shell}. Supported: ${Object.keys(GENERATORS).join(", ")}`);
	}
	return generator(toTree(program));
}

export function registerCompletionCommand(parent: Command): void {
	parent
		.command("completion")
		.description("Output shell completion script")
		.argument("<shell>", "Shell type (bash, zsh, fish)")
		.action((shell: string) => {
			console.log(generateCompletionScript(parent, shell));
			printSummary(`${shell} completions generated`);
		});
}
