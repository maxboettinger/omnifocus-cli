const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const STRIKE = "\x1b[9m";
const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const CYAN = "\x1b[36m";

// Checked per call so tests and long-lived processes see env/TTY changes.
function colorEnabled(stream: NodeJS.WriteStream): boolean {
	const noColor = process.env.NO_COLOR;
	if (noColor !== undefined && noColor !== "") return false;
	const forceColor = process.env.FORCE_COLOR;
	if (forceColor !== undefined && forceColor !== "" && forceColor !== "0") return true;
	return stream.isTTY === true;
}

export function paint(
	code: string,
	s: string,
	stream: NodeJS.WriteStream = process.stdout,
): string {
	return colorEnabled(stream) ? `${code}${s}${RESET}` : s;
}

// Stderr decoration must pass process.stderr, the default is stdout.
export function bold(s: string, stream?: NodeJS.WriteStream): string {
	return paint(BOLD, s, stream);
}
export function dim(s: string, stream?: NodeJS.WriteStream): string {
	return paint(DIM, s, stream);
}
/**
 * Strikethrough. Terminals that do not implement SGR 9 simply ignore it, so
 * never let it be the only carrier of meaning — pair it with a glyph.
 */
export function strike(s: string, stream?: NodeJS.WriteStream): string {
	return paint(STRIKE, s, stream);
}
export function red(s: string, stream?: NodeJS.WriteStream): string {
	return paint(RED, s, stream);
}
export function green(s: string, stream?: NodeJS.WriteStream): string {
	return paint(GREEN, s, stream);
}
export function yellow(s: string, stream?: NodeJS.WriteStream): string {
	return paint(YELLOW, s, stream);
}
export function cyan(s: string, stream?: NodeJS.WriteStream): string {
	return paint(CYAN, s, stream);
}
