import * as preact from '../src/index';

export function createRoot(
	container: preact.ContainerNode,
	options?: preact.RenderOptions
): {
	render(children: preact.ComponentChild): void;
	unmount(): void;
};

export function hydrateRoot(
	container: preact.ContainerNode,
	children: preact.ComponentChild,
	options?: preact.RenderOptions
): ReturnType<typeof createRoot>;
