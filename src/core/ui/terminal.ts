/**
 * Stricter than isTTY: CI logs and dumb terminals cannot render redraws.
 * Mirrors yocto-spinner/ora so our gate and the library's never disagree.
 */

export interface TerminalStream {
	isTTY?: boolean;
}

export function isInteractive(stream: TerminalStream): boolean {
	return stream.isTTY === true && process.env.TERM !== "dumb" && !("CI" in process.env);
}
