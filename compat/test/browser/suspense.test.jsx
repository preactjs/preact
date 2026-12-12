import { act, setupRerender } from 'preact/test-utils';
import { render as coreRender } from 'preact';
import React, {
	createElement,
	render,
	Component,
	Suspense,
	lazy,
	Fragment,
	createContext,
	useState,
	useRef,
	useEffect,
	useLayoutEffect,
	useContext,
	memo,
	createPortal,
	createRef
} from 'preact/compat';
import { setupScratch, teardown } from '../../../test/_util/helpers';
import { createLazy, createSuspender } from './suspense-utils';
import { vi } from 'vitest';

const h = React.createElement;
/* eslint-env browser */

class Catcher extends Component {
	constructor(props) {
		super(props);
		this.state = { error: false };
	}

	componentDidCatch(e) {
		if (e.then) {
			this.setState({ error: { message: '{Promise}' } });
		} else {
			this.setState({ error: e });
		}
	}

	render(props, state) {
		return state.error ? (
			<div>Catcher did catch: {state.error.message}</div>
		) : (
			props.children
		);
	}
}

describe('suspense', () => {
	/** @type {HTMLDivElement} */
	let scratch,
		rerender,
		unhandledEvents = [];

	function onUnhandledRejection(event) {
		unhandledEvents.push(event);
	}

	beforeEach(() => {
		scratch = setupScratch();
		rerender = setupRerender();

		unhandledEvents = [];
		if ('onunhandledrejection' in window) {
			window.addEventListener('unhandledrejection', onUnhandledRejection);
		}
	});

	afterEach(() => {
		teardown(scratch);

		if ('onunhandledrejection' in window) {
			window.removeEventListener('unhandledrejection', onUnhandledRejection);

			if (unhandledEvents.length) {
				throw unhandledEvents[0].reason;
			}
		}
	});

	it('should support lazy', () => {
		const LazyComp = ({ name }) => <div>Hello from {name}</div>;

		/** @type {() => Promise<void>} */
		let resolve;
		const Lazy = lazy(() => {
			const p = new Promise(res => {
				resolve = () => {
					res({ default: LazyComp });
					return p;
				};
			});

			return p;
		});

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Lazy name="LazyComp" />
			</Suspense>,
			scratch
		); // Render initial state
		rerender(); // Re-render with fallback cuz lazy threw

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		return resolve().then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`<div>Hello from LazyComp</div>`);
		});
	});

	it('should not materialize undefined DOM props when suspense resumes', () => {
		const LazyComp = () => <span>Done</span>;

		/** @type {() => Promise<void>} */
		let resolve;
		const Lazy = lazy(() => {
			const p = new Promise(res => {
				resolve = () => {
					res({ default: LazyComp });
					return p;
				};
			});

			return p;
		});

		render(
			<Suspense fallback={<span>Loading</span>}>
				<>
					<input id="test-input" type="text" maxLength={undefined} />
					<textarea id="test-textarea" minLength={null} />
					<Lazy />
				</>
			</Suspense>,
			scratch
		);
		rerender();

		expect(scratch.innerHTML).to.eql(`<span>Loading</span>`);

		return resolve().then(() => {
			rerender();

			const input = scratch.querySelector('#test-input');
			expect(input.getAttribute('maxlength')).to.equal(null);
			expect(input.maxLength).to.equal(-1);

			const textarea = scratch.querySelector('#test-textarea');
			expect(textarea.getAttribute('minlength')).to.equal(null);
			expect(textarea.minLength).to.equal(-1);
		});
	});

	it('should handle lazy component that rejects without returning a component', async () => {
		const errorSpy = vi.fn();
		let renderCount = 0;

		let resolve;
		function fakeImport() {
			const p = new Promise((_, reject) => {
				resolve = () => {
					reject(new Error('import failed'));
					return p;
				};
			});
			return p;
		}

		const SomeComponent = lazy(() =>
			fakeImport().catch(e => {
				console.log('caught', e);
				errorSpy(e);
			})
		);

		const App = () => {
			renderCount++;
			if (renderCount > 5) {
				throw new Error('Infinite loop detected!');
			}

			console.log('RENDER COUNT', renderCount);
			return (
				<div>
					<Suspense fallback={<div>loading</div>}>
						<SomeComponent />
					</Suspense>
				</div>
			);
		};

		render(<App />, scratch);
		rerender();

		expect(scratch.innerHTML).to.contain('loading');

		const assert = () => {
			rerender();

			expect(scratch.innerHTML).to.contain('<div></div>');
			expect(errorSpy).toHaveBeenCalledOnce();
		};

		return resolve().then(assert).catch(assert);
	});

	it('should reset hooks when a component subtree suspends during mount', async () => {
		let resolve;
		let resolved = false;
		let initializations = 0;
		const promise = new Promise(r => {
			resolve = () => {
				resolved = true;
				r();
				return promise;
			};
		});

		function App() {
			const [value] = useState(() => ++initializations);
			if (!resolved) throw promise;
			return <p>{value}</p>;
		}

		render(
			<Suspense fallback="loading">
				<App />
			</Suspense>,
			scratch
		);
		rerender();
		expect(scratch.textContent).to.equal('loading');

		await resolve();
		rerender();
		expect(scratch.innerHTML).to.equal('<p>2</p>');
		expect(initializations).to.equal(2);
	});

	it('should preserve hooks of mounted components', () => {
		/** @type {(v) => void} */
		let set;
		let initialRef;
		const LazyComp = ({ name }) => <div>Hello from {name}</div>;

		/** @type {() => Promise<void>} */
		let resolve;
		const Lazy = lazy(() => {
			const p = new Promise(res => {
				resolve = () => {
					res({ default: LazyComp });
					return p;
				};
			});

			return p;
		});

		const Parent = ({ children }) => {
			const [state, setState] = useState(false);
			const ref = useRef({});
			set = setState;
			if (!initialRef) initialRef = ref;
			else expect(ref).to.equal(initialRef);

			return (
				<div>
					<p>hi</p>
					{state && children}
				</div>
			);
		};

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Parent>
					<Lazy name="LazyComp" />
				</Parent>
			</Suspense>,
			scratch
		);
		expect(scratch.innerHTML).to.eql(`<div><p>hi</p></div>`);

		set(true);
		rerender();

		expect(scratch.innerHTML).to.eql('<div>Suspended...</div>');

		return resolve().then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(
				`<div><p>hi</p><div>Hello from LazyComp</div></div>`
			);
		});
	});

	it('should call effect cleanups and setups when hiding and revealing', async () => {
		/** @type {(v) => void} */
		let set;
		const effectSetupSpy = vi.fn();
		const effectSpy = vi.fn();
		const effectWithoutCleanupSpy = vi.fn();
		const layoutEffectSetupSpy = vi.fn();
		const layoutEffectSpy = vi.fn();
		const layoutEffectWithoutCleanupSpy = vi.fn();
		const LazyComp = ({ name }) => <div>Hello from {name}</div>;

		/** @type {() => Promise<void>} */
		let resolve;
		const Lazy = lazy(() => {
			const p = new Promise(res => {
				resolve = () => {
					res({ default: LazyComp });
					return p;
				};
			});

			return p;
		});

		const Parent = ({ children }) => {
			const [state, setState] = useState(false);
			set = setState;
			useEffect(() => {
				effectSetupSpy();
				return () => {
					effectSpy();
				};
			}, [state]);
			useEffect(effectWithoutCleanupSpy, [state]);

			useLayoutEffect(() => {
				layoutEffectSetupSpy();
				return () => {
					layoutEffectSpy();
				};
			}, []);
			useLayoutEffect(layoutEffectWithoutCleanupSpy, []);

			return state ? (
				<div>{children}</div>
			) : (
				<div>
					<p>hi</p>
				</div>
			);
		};

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Parent>
					<Lazy name="LazyComp" />
				</Parent>
			</Suspense>,
			scratch
		);
		expect(layoutEffectSetupSpy).toHaveBeenCalledOnce();
		expect(layoutEffectWithoutCleanupSpy).toHaveBeenCalledOnce();

		set(true);
		rerender();
		expect(scratch.innerHTML).to.eql('<div>Suspended...</div>');

		expect(effectSetupSpy).toHaveBeenCalledOnce();
		expect(effectWithoutCleanupSpy).toHaveBeenCalledOnce();
		expect(effectSpy).toHaveBeenCalledOnce();
		expect(layoutEffectSpy).toHaveBeenCalledOnce();

		await resolve();
		await act(() => rerender());
		expect(effectSpy).toHaveBeenCalledOnce();
		expect(layoutEffectSpy).toHaveBeenCalledOnce();
		expect(effectSetupSpy).toHaveBeenCalledTimes(2);
		expect(effectWithoutCleanupSpy).toHaveBeenCalledTimes(2);
		expect(layoutEffectSetupSpy).toHaveBeenCalledTimes(2);
		expect(layoutEffectWithoutCleanupSpy).toHaveBeenCalledTimes(2);
		expect(scratch.innerHTML).to.eql(
			`<div><div>Hello from LazyComp</div></div>`
		);
	});

	it('should run a layout effect with changed deps once when revealed', async () => {
		let promise = Promise.resolve();
		let set;
		let first = true;
		const setup = vi.fn();
		const cleanup = vi.fn();
		function App() {
			const [n, setN] = useState(0);
			set = setN;
			useLayoutEffect(() => {
				setup(n);
				return () => cleanup(n);
			}, [n]);
			if (n && first) {
				first = false;
				throw promise;
			}
			return <p>{n}</p>;
		}

		render(
			<Suspense fallback="loading">
				<App />
			</Suspense>,
			scratch
		);
		expect(setup).toHaveBeenCalledTimes(1);

		set(1);
		rerender();
		expect(scratch.textContent).to.equal('loading');
		expect(cleanup).toHaveBeenCalledTimes(1);

		await promise;
		await act(() => rerender());
		expect(scratch.textContent).to.equal('1');
		expect(setup.mock.calls).to.deep.equal([[0], [1]]);
		expect(cleanup).toHaveBeenCalledTimes(1);
	});

	it('should handle a promise thrown from a layout effect', () => {
		let threw = false;
		function App() {
			useLayoutEffect(() => {
				if (!threw) {
					threw = true;
					throw Promise.resolve();
				}
			});
			return <p>x</p>;
		}

		render(
			<Suspense fallback="loading">
				<App />
			</Suspense>,
			scratch
		);
		rerender();
	});

	it('should support a call to setState before rendering the fallback', () => {
		const LazyComp = ({ name }) => <div>Hello from {name}</div>;

		/** @type {() => Promise<void>} */
		let resolve;
		const Lazy = lazy(() => {
			const p = new Promise(res => {
				resolve = () => {
					res({ default: LazyComp });
					return p;
				};
			});

			return p;
		});

		/** @type {(Object) => void} */
		let setState;
		class App extends Component {
			constructor(props) {
				super(props);
				this.state = {};
				setState = this.setState.bind(this);
			}
			render(props, state) {
				return (
					<Fragment>
						<Suspense fallback={<div>Suspended...</div>}>
							<Lazy name="LazyComp" />
						</Suspense>
					</Fragment>
				);
			}
		}

		render(<App />, scratch); // Render initial state

		setState({ foo: 'bar' });
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		return resolve().then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`<div>Hello from LazyComp</div>`);
		});
	});

	it('lazy should forward refs', () => {
		const LazyComp = props => <div ref={props.ref} />;
		let ref = {};

		/** @type {() => Promise<void>} */
		let resolve;
		const Lazy = lazy(() => {
			const p = new Promise(res => {
				resolve = () => {
					res({ default: LazyComp });
					return p;
				};
			});

			return p;
		});

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Lazy ref={ref} />
			</Suspense>,
			scratch
		);
		rerender();

		return resolve().then(() => {
			rerender();
			expect(ref.current).to.equal(scratch.firstChild);
		});
	});

	it('should not duplicate DOM when suspending while rendering', () => {
		scratch.innerHTML = '<div>Hello</div>';

		const [Lazy, resolve] = createLazy();
		render(
			<Suspense>
				<Lazy />
			</Suspense>,
			scratch
		);
		rerender(); // Flush rerender queue to mimic what preact will really do
		expect(scratch.innerHTML).to.equal('');

		return resolve(() => <div>Hello</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.equal('<div>Hello</div>');
		});
	});

	it('should suspend when a promise is thrown', () => {
		class ClassWrapper extends Component {
			render(props) {
				return <div id="class-wrapper">{props.children}</div>;
			}
		}

		const FuncWrapper = props => <div id="func-wrapper">{props.children}</div>;

		const [Suspender, suspend] = createSuspender(() => (
			<div id="initial-contents">Hello</div>
		));

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<ClassWrapper>
					<FuncWrapper>
						<Suspender />
					</FuncWrapper>
				</ClassWrapper>
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(
			`<div id="class-wrapper"><div id="func-wrapper"><div id="initial-contents">Hello</div></div></div>`
		);

		const [resolve] = suspend();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		return resolve(() => <div id="resolved-contents">Hello2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(
				`<div id="class-wrapper"><div id="func-wrapper"><div id="resolved-contents">Hello2</div></div></div>`
			);
		});
	});

	it('should properly call lifecycle methods of an initially suspending component', () => {
		/** @type {() => Promise<void>} */
		let resolve;
		let resolved = false;
		const promise = new Promise(_resolve => {
			resolve = () => {
				resolved = true;
				_resolve();
				return promise;
			};
		});

		class LifecycleSuspender extends Component {
			render() {
				if (!resolved) {
					throw promise;
				}
				return <div>Lifecycle</div>;
			}
			componentWillMount() {}
			componentDidMount() {}
			componentDidUpdate() {}
			componentWillUnmount() {}
		}

		const lifecycles = LifecycleSuspender.prototype;
		vi.spyOn(lifecycles, 'componentWillMount');
		vi.spyOn(lifecycles, 'componentDidMount');
		vi.spyOn(lifecycles, 'componentDidUpdate');
		vi.spyOn(lifecycles, 'componentWillUnmount');

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<LifecycleSuspender />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(``);
		expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidMount).not.toHaveBeenCalled();
		expect(lifecycles.componentDidUpdate).not.toHaveBeenCalled();
		expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();

		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);
		expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidMount).not.toHaveBeenCalled();
		expect(lifecycles.componentDidUpdate).not.toHaveBeenCalled();
		expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();

		return resolve().then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`<div>Lifecycle</div>`);

			expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
			expect(lifecycles.componentDidMount).toHaveBeenCalledOnce();
			// TODO: This is unexpected. See TODO in next test regarding this and preactjs/preact#2098
			expect(lifecycles.componentDidUpdate).toHaveBeenCalledOnce();
			expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();
		});
	});

	it('should properly call lifecycle methods and maintain state of a delayed suspending component', () => {
		/** @type {() => void} */
		let increment;

		/** @type {() => Promise<void>} */
		let resolve;
		let resolved = false;
		const promise = new Promise(_resolve => {
			resolve = () => {
				resolved = true;
				_resolve();
				return promise;
			};
		});

		class LifecycleSuspender extends Component {
			constructor(props) {
				super(props);
				this.state = { count: 0 };

				increment = () => this.setState(({ count }) => ({ count: count + 1 }));
			}
			render() {
				if (this.state.count == 2 && !resolved) {
					throw promise;
				}

				return (
					<Fragment>
						<p>Count: {this.state.count}</p>
					</Fragment>
				);
			}
			componentWillMount() {}
			componentDidMount() {}
			componentWillUnmount() {}
			componentDidUpdate() {}
		}

		const lifecycles = LifecycleSuspender.prototype;
		vi.spyOn(lifecycles, 'componentWillMount');
		vi.spyOn(lifecycles, 'componentDidMount');
		vi.spyOn(lifecycles, 'componentDidUpdate');
		vi.spyOn(lifecycles, 'componentWillUnmount');

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<LifecycleSuspender />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`<p>Count: 0</p>`);
		expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidUpdate).not.toHaveBeenCalled();
		expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();

		increment();
		rerender();

		expect(scratch.innerHTML).to.eql(`<p>Count: 1</p>`);
		expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidUpdate).toHaveBeenCalledOnce();
		expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();

		increment();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);
		expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidUpdate).toHaveBeenCalledOnce();
		expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();

		return resolve().then(() => {
			rerender();

			expect(scratch.innerHTML).to.eql(`<p>Count: 2</p>`);
			expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
			expect(lifecycles.componentDidMount).toHaveBeenCalledOnce();
			// TODO: This is called thrice since the cDU queued up after the second
			// increment is never cleared once the component suspends. So when it
			// resumes and the component is rerendered, we queue up another cDU so
			// cDU is called an extra time.
			expect(lifecycles.componentDidUpdate).toHaveBeenCalledTimes(3);
			expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();
		});
	});

	it('should not call lifecycle methods when a sibling suspends', () => {
		class LifecycleLogger extends Component {
			render() {
				return <div>Lifecycle</div>;
			}
			componentWillMount() {}
			componentDidMount() {}
			componentDidUpdate() {}
			componentWillUnmount() {}
		}

		const lifecycles = LifecycleLogger.prototype;
		vi.spyOn(lifecycles, 'componentWillMount');
		vi.spyOn(lifecycles, 'componentDidMount');
		vi.spyOn(lifecycles, 'componentDidUpdate');
		vi.spyOn(lifecycles, 'componentWillUnmount');

		const [Suspender, suspend] = createSuspender(() => <div>Suspense</div>);

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Suspender />
				<LifecycleLogger />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`<div>Suspense</div><div>Lifecycle</div>`);
		expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidUpdate).not.toHaveBeenCalled();
		expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();

		const [resolve] = suspend();

		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);
		expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidUpdate).not.toHaveBeenCalled();
		expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();

		return resolve(() => <div>Suspense 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(
				`<div>Suspense 2</div><div>Lifecycle</div>`
			);

			expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
			expect(lifecycles.componentDidMount).toHaveBeenCalledOnce();
			expect(lifecycles.componentDidUpdate).toHaveBeenCalledOnce();
			expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();
		});
	});

	it("should call fallback's lifecycle methods when suspending", () => {
		class LifecycleLogger extends Component {
			render() {
				return <div>Lifecycle</div>;
			}
			componentWillMount() {}
			componentDidMount() {}
			componentWillUnmount() {}
		}

		const lifecycles = LifecycleLogger.prototype;
		vi.spyOn(lifecycles, 'componentWillMount');
		vi.spyOn(lifecycles, 'componentDidMount');
		vi.spyOn(lifecycles, 'componentWillUnmount');

		const [Suspender, suspend] = createSuspender(() => <div>Suspense</div>);

		render(
			<Suspense fallback={<LifecycleLogger />}>
				<Suspender />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`<div>Suspense</div>`);
		expect(lifecycles.componentWillMount).not.toHaveBeenCalled();
		expect(lifecycles.componentDidMount).not.toHaveBeenCalled();
		expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();

		const [resolve] = suspend();

		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Lifecycle</div>`);
		expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentDidMount).toHaveBeenCalledOnce();
		expect(lifecycles.componentWillUnmount).not.toHaveBeenCalled();

		return resolve(() => <div>Suspense 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`<div>Suspense 2</div>`);

			expect(lifecycles.componentWillMount).toHaveBeenCalledOnce();
			expect(lifecycles.componentDidMount).toHaveBeenCalledOnce();
			expect(lifecycles.componentWillUnmount).toHaveBeenCalledOnce();
		});
	});

	it('should keep state of siblings when suspending', () => {
		/** @type {(state: { s: string }) => void} */
		let setState;
		class Stateful extends Component {
			constructor(props) {
				super(props);
				setState = this.setState.bind(this);
				this.state = { s: 'initial' };
			}
			render(props, state) {
				return <div>Stateful: {state.s}</div>;
			}
		}

		const [Suspender, suspend] = createSuspender(() => <div>Suspense</div>);

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Suspender />
				<Stateful />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(
			`<div>Suspense</div><div>Stateful: initial</div>`
		);

		setState({ s: 'first' });
		rerender();

		expect(scratch.innerHTML).to.eql(
			`<div>Suspense</div><div>Stateful: first</div>`
		);

		const [resolve] = suspend();

		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		return resolve(() => <div>Suspense 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(
				`<div>Suspense 2</div><div>Stateful: first</div>`
			);
		});
	});

	it('should allow children to update state while suspending', () => {
		/** @type {(state: { s: string }) => void} */
		let setState;
		class Stateful extends Component {
			constructor(props) {
				super(props);
				setState = this.setState.bind(this);
				this.state = { s: 'initial' };
			}
			render(props, state) {
				return <div>Stateful: {state.s}</div>;
			}
		}

		const [Suspender, suspend] = createSuspender(() => <div>Suspense</div>);

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Suspender />
				<Stateful />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(
			`<div>Suspense</div><div>Stateful: initial</div>`
		);

		setState({ s: 'first' });
		rerender();

		expect(scratch.innerHTML).to.eql(
			`<div>Suspense</div><div>Stateful: first</div>`
		);

		const [resolve] = suspend();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		setState({ s: 'second' });
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		return resolve(() => <div>Suspense 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(
				`<div>Suspense 2</div><div>Stateful: second</div>`
			);
		});
	});

	it('should allow siblings of Suspense to update state while suspending', () => {
		/** @type {(state: { s: string }) => void} */
		let setState;
		class Stateful extends Component {
			constructor(props) {
				super(props);
				setState = this.setState.bind(this);
				this.state = { s: 'initial' };
			}
			render(props, state) {
				return <div>Stateful: {state.s}</div>;
			}
		}

		const [Suspender, suspend] = createSuspender(() => <div>Suspense</div>);

		render(
			<Fragment>
				<Suspense fallback={<div>Suspended...</div>}>
					<Suspender />
				</Suspense>
				<Stateful />
			</Fragment>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(
			`<div>Suspense</div><div>Stateful: initial</div>`
		);

		setState({ s: 'first' });
		rerender();

		expect(scratch.innerHTML).to.eql(
			`<div>Suspense</div><div>Stateful: first</div>`
		);

		const [resolve] = suspend();

		rerender();

		expect(scratch.innerHTML).to.eql(
			`<div>Suspended...</div><div>Stateful: first</div>`
		);

		setState({ s: 'second' });
		rerender();

		expect(scratch.innerHTML).to.eql(
			`<div>Suspended...</div><div>Stateful: second</div>`
		);

		return resolve(() => <div>Suspense 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(
				`<div>Suspense 2</div><div>Stateful: second</div>`
			);
		});
	});

	it('should mount DOM in a parked component without throwing and keep its refs (#5251)', () => {
		/** @type {(v: boolean) => void} */
		let setSlot;
		const ref = vi.fn();
		const layout = vi.fn();

		function Slot() {
			const [show, set] = useState(false);
			setSlot = set;
			useLayoutEffect(() => {
				if (show) layout();
			}, [show]);
			return show ? <header ref={ref}>bar</header> : null;
		}

		const [Suspender, suspend] = createSuspender(() => (
			<div id="page">page</div>
		));

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Slot />
				<Suspender />
				<footer>foot</footer>
			</Suspense>,
			scratch
		);
		expect(scratch.innerHTML).to.equal(
			'<div id="page">page</div><footer>foot</footer>'
		);

		// 1. Park the subtree
		const [resolve] = suspend();
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		// 2. Mount new DOM while parked: the insertion reference is a sibling
		// that was removed from the document, which used to throw NotFoundError
		setSlot(true);
		expect(() => rerender()).not.to.throw();
		expect(ref).toHaveBeenCalledTimes(1);
		expect(layout).toHaveBeenCalledTimes(1);
		// The new DOM went into the detached container, not the document
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');
		expect(document.contains(ref.mock.calls[0][0])).to.equal(false);
		expect(ref.mock.calls[0][0].parentNode.nodeName).to.equal('DIV');

		// 3. Any further update while parked must not re-run mount work
		setSlot(true);
		rerender();

		// 4. Resolve: the new DOM is restored at the right position
		return resolve(() => <div id="page">page2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.equal(
				'<header>bar</header><div id="page">page2</div><footer>foot</footer>'
			);
			expect(ref).toHaveBeenCalledTimes(1);
			expect(ref.mock.calls[0][0]).to.equal(scratch.firstChild);
			expect(layout).toHaveBeenCalledTimes(1);
		});
	});
	it('should suspend with custom error boundary', () => {
		const [Suspender, suspend] = createSuspender(() => (
			<div>within error boundary</div>
		));

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Catcher>
					<Suspender />
				</Catcher>
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`<div>within error boundary</div>`);

		const [resolve] = suspend();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		return resolve(() => <div>within error boundary 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`<div>within error boundary 2</div>`);
		});
	});

	it('should allow multiple sibling children to suspend', () => {
		const [Suspender1, suspend1] = createSuspender(() => (
			<div>Hello first</div>
		));
		const [Suspender2, suspend2] = createSuspender(() => (
			<div>Hello second</div>
		));

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Catcher>
					<Suspender1 />
					<Suspender2 />
				</Catcher>
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(
			`<div>Hello first</div><div>Hello second</div>`
		);
		expect(Suspender1.prototype.render).toHaveBeenCalledOnce();
		expect(Suspender2.prototype.render).toHaveBeenCalledOnce();

		const [resolve1] = suspend1();
		const [resolve2] = suspend2();
		expect(Suspender1.prototype.render).toHaveBeenCalledOnce();
		expect(Suspender2.prototype.render).toHaveBeenCalledOnce();

		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);
		expect(Suspender1.prototype.render).toHaveBeenCalledTimes(2);
		expect(Suspender2.prototype.render).toHaveBeenCalledTimes(2);

		return resolve1(() => <div>Hello first 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);
			expect(Suspender1.prototype.render).toHaveBeenCalledTimes(2);
			expect(Suspender2.prototype.render).toHaveBeenCalledTimes(2);

			return resolve2(() => <div>Hello second 2</div>).then(() => {
				rerender();
				expect(scratch.innerHTML).to.eql(
					`<div>Hello first 2</div><div>Hello second 2</div>`
				);
				expect(Suspender1.prototype.render).toHaveBeenCalledTimes(3);
				expect(Suspender2.prototype.render).toHaveBeenCalledTimes(3);
			});
		});
	});

	it('should call multiple nested sibling suspending components render in one go', () => {
		const [Suspender1, suspend1] = createSuspender(() => (
			<div>Hello first</div>
		));
		const [Suspender2, suspend2] = createSuspender(() => (
			<div>Hello second</div>
		));

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Catcher>
					<Suspender1 />
					<div>
						<Suspender2 />
					</div>
				</Catcher>
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(
			`<div>Hello first</div><div><div>Hello second</div></div>`
		);
		expect(Suspender1.prototype.render).toHaveBeenCalledOnce();
		expect(Suspender2.prototype.render).toHaveBeenCalledOnce();

		const [resolve1] = suspend1();
		const [resolve2] = suspend2();
		expect(Suspender1.prototype.render).toHaveBeenCalledOnce();
		expect(Suspender2.prototype.render).toHaveBeenCalledOnce();

		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);
		expect(Suspender1.prototype.render).toHaveBeenCalledTimes(2);
		expect(Suspender2.prototype.render).toHaveBeenCalledTimes(2);

		return resolve1(() => <div>Hello first 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);
			expect(Suspender1.prototype.render).toHaveBeenCalledTimes(2);
			expect(Suspender2.prototype.render).toHaveBeenCalledTimes(2);

			return resolve2(() => <div>Hello second 2</div>).then(() => {
				rerender();
				expect(scratch.innerHTML).to.eql(
					`<div>Hello first 2</div><div><div>Hello second 2</div></div>`
				);
				expect(Suspender1.prototype.render).toHaveBeenCalledTimes(3);
				expect(Suspender2.prototype.render).toHaveBeenCalledTimes(3);
			});
		});
	});

	it('should support text directly under Suspense', () => {
		const [Suspender, suspend] = createSuspender(() => <div>Hello</div>);

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				Text
				{/* Adding a <div> here will make things work... */}
				<Suspender />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`Text<div>Hello</div>`);

		const [resolve] = suspend();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		return resolve(() => <div>Hello 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`Text<div>Hello 2</div>`);
		});
	});

	it('should support to change DOM tag directly under suspense', () => {
		/** @type {(state: {tag: string}) => void} */
		let setState;
		class StatefulComp extends Component {
			constructor(props) {
				super(props);
				setState = this.setState.bind(this);
				this.state = {
					tag: props.defaultTag
				};
			}
			render(props, { tag: Tag }) {
				return <Tag>Stateful</Tag>;
			}
		}

		const [Suspender, suspend] = createSuspender(() => <div>Hello</div>);

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<StatefulComp defaultTag="div" />
				<Suspender />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`<div>Stateful</div><div>Hello</div>`);

		const [resolve] = suspend();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		setState({ tag: 'article' });

		return resolve(() => <div>Hello 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(
				`<article>Stateful</article><div>Hello 2</div>`
			);
		});
	});

	it('should only suspend the most inner Suspend', () => {
		const [Suspender, suspend] = createSuspender(() => <div>Hello</div>);

		render(
			<Suspense fallback={<div>Suspended... 1</div>}>
				Not suspended...
				<Suspense fallback={<div>Suspended... 2</div>}>
					<Catcher>
						<Suspender />
					</Catcher>
				</Suspense>
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`Not suspended...<div>Hello</div>`);

		const [resolve] = suspend();
		rerender();

		expect(scratch.innerHTML).to.eql(
			`Not suspended...<div>Suspended... 2</div>`
		);

		return resolve(() => <div>Hello 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`Not suspended...<div>Hello 2</div>`);
		});
	});

	it('should throw when missing Suspense', () => {
		const [Suspender, suspend] = createSuspender(() => <div>Hello</div>);

		render(
			<Catcher>
				<Suspender />
			</Catcher>,
			scratch
		);
		rerender();
		expect(scratch.innerHTML).to.eql(`<div>Hello</div>`);

		suspend();
		rerender();
		expect(scratch.innerHTML).to.eql(`<div>Catcher did catch: {Promise}</div>`);
	});

	[null, undefined].forEach(value => {
		it(`should pass a thrown ${value} to the error boundary`, () => {
			const caught = [];
			class Boundary extends Component {
				componentDidCatch(error) {
					caught.push(error);
					this.setState({ failed: true });
				}

				render(props, state) {
					return state.failed ? 'caught' : props.children;
				}
			}

			function Thrower() {
				throw value;
			}

			render(
				<Boundary>
					<Suspense fallback={<div>Suspended...</div>}>
						<Thrower />
					</Suspense>
				</Boundary>,
				scratch
			);
			rerender();

			expect(caught).to.deep.equal([value]);
			expect(scratch.innerHTML).to.equal('caught');
		});
	});

	it("should throw when lazy's loader throws", () => {
		/** @type {() => Promise<any>} */
		let reject;
		const ThrowingLazy = lazy(() => {
			const prom = new Promise((res, rej) => {
				reject = () => {
					rej(new Error("Thrown in lazy's loader..."));
					return prom;
				};
			});

			return prom;
		});

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Catcher>
					<ThrowingLazy />
				</Catcher>
			</Suspense>,
			scratch
		);
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		return reject().then(
			() => {
				expect.fail('Suspended promises resolved instead of rejected.');
			},
			() => {
				rerender();
				expect(scratch.innerHTML).to.eql(
					`<div>Catcher did catch: Thrown in lazy's loader...</div>`
				);
			}
		);
	});

	it('should support null fallback', () => {
		const [Suspender, suspend] = createSuspender(() => <div>Hello</div>);

		render(
			<div id="wrapper">
				<Suspense fallback={null}>
					<div id="inner">
						<Suspender />
					</div>
				</Suspense>
			</div>,
			scratch
		);
		expect(scratch.innerHTML).to.equal(
			`<div id="wrapper"><div id="inner"><div>Hello</div></div></div>`
		);

		const [resolve] = suspend();
		rerender();
		expect(scratch.innerHTML).to.equal(`<div id="wrapper"></div>`);

		return resolve(() => <div>Hello2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.equal(
				`<div id="wrapper"><div id="inner"><div>Hello2</div></div></div>`
			);
		});
	});

	it('should support suspending multiple times', () => {
		const [Suspender, suspend] = createSuspender(() => (
			<div>initial render</div>
		));
		const Loading = () => <div>Suspended...</div>;

		render(
			<Suspense fallback={<Loading />}>
				<Suspender />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`<div>initial render</div>`);

		let [resolve] = suspend();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		return resolve(() => <div>Hello1</div>)
			.then(() => {
				// Rerender promise resolution
				rerender();
				expect(scratch.innerHTML).to.eql(`<div>Hello1</div>`);

				// suspend again
				[resolve] = suspend();
				rerender();

				expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

				return resolve(() => <div>Hello2</div>);
			})
			.then(() => {
				// Rerender promise resolution
				rerender();
				expect(scratch.innerHTML).to.eql(`<div>Hello2</div>`);
			});
	});

	it("should correctly render when a suspended component's child also suspends", () => {
		const [Suspender1, suspend1] = createSuspender(() => <div>Hello1</div>);
		const [LazyChild, resolveChild] = createLazy();

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Suspender1 />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.equal(`<div>Hello1</div>`);

		let [resolve1] = suspend1();
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		return resolve1(() => <LazyChild />)
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

				return resolveChild(() => <div>All done!</div>);
			})
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal('<div>All done!</div>');
			});
	});

	it('should correctly render nested Suspense components', () => {
		// Inspired by the nested-suspense demo from #1865
		// TODO: Explore writing a test that varies the loading orders

		const [Lazy1, resolve1] = createLazy();
		const [Lazy2, resolve2] = createLazy();
		const [Lazy3, resolve3] = createLazy();

		const Loading = () => <div>Suspended...</div>;
		const loadingHtml = `<div>Suspended...</div>`;

		render(
			<Suspense fallback={<Loading />}>
				<Lazy1 />
				<div>
					<Suspense fallback={<Loading />}>
						<Lazy2 />
					</Suspense>
					<Lazy3 />
				</div>
				<b>4</b>
			</Suspense>,
			scratch
		);
		rerender(); // Rerender with the fallback HTML

		expect(scratch.innerHTML).to.equal(loadingHtml);

		return resolve1(() => <b>1</b>)
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal(loadingHtml);

				return resolve3(() => <b>3</b>);
			})
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal(
					`<b>1</b><div>${loadingHtml}<b>3</b></div><b>4</b>`
				);

				return resolve2(() => <b>2</b>);
			})
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal(
					`<b>1</b><div><b>2</b><b>3</b></div><b>4</b>`
				);
			});
	});

	it('should correctly render nested Suspense components without intermediate DOM #2747', () => {
		const [ProfileDetails, resolveDetails] = createLazy();
		const [ProfileTimeline, resolveTimeline] = createLazy();

		function ProfilePage() {
			return (
				<Suspense fallback={<h1>Loading profile...</h1>}>
					<ProfileDetails />
					<Suspense fallback={<h2>Loading posts...</h2>}>
						<ProfileTimeline />
					</Suspense>
				</Suspense>
			);
		}

		render(<ProfilePage />, scratch);
		rerender(); // Render fallback

		expect(scratch.innerHTML).to.equal('<h1>Loading profile...</h1>');

		return resolveDetails(() => <h1>Ringo Starr</h1>)
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal(
					'<h1>Ringo Starr</h1><h2>Loading posts...</h2>'
				);

				return resolveTimeline(() => <p>Timeline details</p>);
			})
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal(
					'<h1>Ringo Starr</h1><p>Timeline details</p>'
				);
			});
	});

	it('should correctly render Suspense components inside Fragments', () => {
		// Issue #2106.

		const [Lazy1, resolve1] = createLazy();
		const [Lazy2, resolve2] = createLazy();
		const [Lazy3, resolve3] = createLazy();

		const Loading = () => <div>Suspended...</div>;
		const loadingHtml = `<div>Suspended...</div>`;

		render(
			<Fragment>
				<Suspense fallback={<Loading />}>
					<Lazy1 />
				</Suspense>
				<Fragment>
					<Suspense fallback={<Loading />}>
						<Lazy2 />
					</Suspense>
				</Fragment>
				<Suspense fallback={<Loading />}>
					<Lazy3 />
				</Suspense>
			</Fragment>,
			scratch
		);

		rerender();
		expect(scratch.innerHTML).to.eql(
			`${loadingHtml}${loadingHtml}${loadingHtml}`
		);

		return resolve2(() => <span>2</span>)
			.then(() => {
				return resolve1(() => <span>1</span>);
			})
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.eql(
					`<span>1</span><span>2</span>${loadingHtml}`
				);
				return resolve3(() => <span>3</span>);
			})
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.eql(
					`<span>1</span><span>2</span><span>3</span>`
				);
			});
	});

	it('should not render any of the children if one child suspends', () => {
		const [Lazy, resolve] = createLazy();

		const Loading = () => <div>Suspended...</div>;
		const loadingHtml = `<div>Suspended...</div>`;

		render(
			<Suspense fallback={<Loading />}>
				<Lazy />
				<div>World</div>
			</Suspense>,
			scratch
		);
		rerender();
		expect(scratch.innerHTML).to.eql(loadingHtml);

		return resolve(() => <div>Hello</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.equal(`<div>Hello</div><div>World</div>`);
		});
	});

	it('should render correctly when multiple children suspend with the same promise', () => {
		/** @type {() => Promise<void>} */
		let resolve;
		let resolved = false;
		const promise = new Promise(_resolve => {
			resolve = () => {
				resolved = true;
				_resolve();
				return promise;
			};
		});

		const Child = props => {
			if (!resolved) {
				throw promise;
			}
			return props.children;
		};

		const Loading = () => <div>Suspended...</div>;
		const loadingHtml = `<div>Suspended...</div>`;

		render(
			<Suspense fallback={<Loading />}>
				<Child>
					<div>A</div>
				</Child>
				<Child>
					<div>B</div>
				</Child>
			</Suspense>,
			scratch
		);
		rerender();
		expect(scratch.innerHTML).to.eql(loadingHtml);

		return resolve().then(() => {
			resolved = true;
			rerender();
			expect(scratch.innerHTML).to.equal(`<div>A</div><div>B</div>`);
		});
	});

	it('should un-suspend when suspender unmounts', () => {
		const [Suspender, suspend] = createSuspender(() => <div>Suspender</div>);

		/** @type {() => void} */
		let hide;

		class Conditional extends Component {
			constructor(props) {
				super(props);
				this.state = { show: true };

				hide = () => {
					this.setState({ show: false });
				};
			}

			render(props, { show }) {
				return (
					<div>
						conditional {show ? 'show' : 'hide'}
						{show && <Suspender />}
					</div>
				);
			}
		}

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Conditional />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(
			`<div>conditional show<div>Suspender</div></div>`
		);
		expect(Suspender.prototype.render).toHaveBeenCalledOnce();

		suspend();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		hide();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>conditional hide</div>`);
	});

	it('should allow suspended multiple times', async () => {
		const [Suspender1, suspend1] = createSuspender(() => (
			<div>Suspender 1</div>
		));
		const [Suspender2, suspend2] = createSuspender(() => (
			<div>Suspender 2</div>
		));

		/** @type {() => void} */
		let hide, resolve;

		class Conditional extends Component {
			constructor(props) {
				super(props);
				this.state = { show: true };

				hide = () => {
					this.setState({ show: false });
				};
			}

			render(props, { show }) {
				return (
					<div>
						conditional {show ? 'show' : 'hide'}
						{show && (
							<Suspense fallback="Suspended">
								<Suspender1 />
								<Suspender2 />
							</Suspense>
						)}
					</div>
				);
			}
		}

		render(<Conditional />, scratch);
		expect(scratch.innerHTML).to.eql(
			'<div>conditional show<div>Suspender 1</div><div>Suspender 2</div></div>'
		);

		resolve = suspend1()[0];
		rerender();
		expect(scratch.innerHTML).to.eql('<div>conditional showSuspended</div>');

		await resolve(() => <div>Done 1</div>);
		rerender();
		expect(scratch.innerHTML).to.eql(
			'<div>conditional show<div>Done 1</div><div>Suspender 2</div></div>'
		);

		resolve = suspend2()[0];
		rerender();
		expect(scratch.innerHTML).to.eql('<div>conditional showSuspended</div>');

		await resolve(() => <div>Done 2</div>);
		rerender();
		expect(scratch.innerHTML).to.eql(
			'<div>conditional show<div>Done 1</div><div>Done 2</div></div>'
		);

		hide();
		rerender();
		expect(scratch.innerHTML).to.eql('<div>conditional hide</div>');
	});

	it('should allow same component to be suspended multiple times', async () => {
		const cache = { 1: true };
		function Lazy({ value }) {
			if (!cache[value]) {
				throw new Promise(resolve => {
					cache[value] = resolve;
				});
			}
			return <div>{`Lazy ${value}`}</div>;
		}

		/** @type {() => void} */
		let hide,
			/** @type {(v) => void} */
			setValue;

		class Conditional extends Component {
			constructor(props) {
				super(props);
				this.state = { show: true, value: '1' };

				hide = () => {
					this.setState({ show: false });
				};
				setValue = value => {
					this.setState({ value });
				};
			}

			render(props, { show, value }) {
				return (
					<div>
						conditional {show ? 'show' : 'hide'}
						{show && (
							<Suspense fallback="Suspended">
								<Lazy value={value} />
							</Suspense>
						)}
					</div>
				);
			}
		}

		render(<Conditional />, scratch);
		expect(scratch.innerHTML).to.eql(
			'<div>conditional show<div>Lazy 1</div></div>'
		);

		setValue('2');
		rerender();

		expect(scratch.innerHTML).to.eql('<div>conditional showSuspended</div>');

		await cache[2]();
		rerender();

		expect(scratch.innerHTML).to.eql(
			'<div>conditional show<div>Lazy 2</div></div>'
		);

		setValue('3');
		rerender();

		expect(scratch.innerHTML).to.eql('<div>conditional showSuspended</div>');

		await cache[3]();
		rerender();
		expect(scratch.innerHTML).to.eql(
			'<div>conditional show<div>Lazy 3</div></div>'
		);

		hide();
		rerender();
		expect(scratch.innerHTML).to.eql('<div>conditional hide</div>');
	});

	it('should allow resolve suspense promise after unmounts', async () => {
		const [Suspender, suspend] = createSuspender(() => <div>Suspender</div>);

		/** @type {() => void} */
		let hide, resolve;

		class Conditional extends Component {
			constructor(props) {
				super(props);
				this.state = { show: true };

				hide = () => {
					this.setState({ show: false });
				};
			}

			render(props, { show }) {
				return (
					<div>
						conditional {show ? 'show' : 'hide'}
						{show && (
							<Suspense fallback="Suspended">
								<Suspender />
							</Suspense>
						)}
					</div>
				);
			}
		}

		render(<Conditional />, scratch);
		expect(scratch.innerHTML).to.eql(
			'<div>conditional show<div>Suspender</div></div>'
		);

		resolve = suspend()[0];
		rerender();
		expect(scratch.innerHTML).to.eql('<div>conditional showSuspended</div>');

		hide();
		rerender();
		expect(scratch.innerHTML).to.eql('<div>conditional hide</div>');

		await resolve(() => <div>Done</div>);
		rerender();
		expect(scratch.innerHTML).to.eql('<div>conditional hide</div>');
	});

	it('should support updating state while suspended', async () => {
		const [Suspender, suspend] = createSuspender(() => <div>Suspender</div>);

		/** @type {() => void} */
		let increment;

		class Updater extends Component {
			constructor(props) {
				super(props);
				this.state = { i: 0 };

				increment = () => {
					this.setState(({ i }) => ({ i: i + 1 }));
				};
			}

			render(props, { i }) {
				return (
					<div>
						i: {i}
						<Suspender />
					</div>
				);
			}
		}

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Updater />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`<div>i: 0<div>Suspender</div></div>`);
		expect(Suspender.prototype.render).toHaveBeenCalledOnce();

		const [resolve] = suspend();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		increment();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		await resolve(() => <div>Resolved</div>);
		rerender();

		expect(scratch.innerHTML).to.equal(`<div>i: 1<div>Resolved</div></div>`);

		increment();
		rerender();

		expect(scratch.innerHTML).to.equal(`<div>i: 2<div>Resolved</div></div>`);
	});

	[false, true].forEach(bailout => {
		it(`should route errors from a parked child of a component that suspended on update${bailout ? ' after its boundary bailed out' : ''}`, async () => {
			let resolve,
				setValue,
				updateLayout,
				childThrows = false;
			const promise = new Promise(r => (resolve = r));

			function Child() {
				const [value, set] = useState(0);
				setValue = set;
				if (childThrows) {
					childThrows = false;
					throw new Error('child');
				}
				return <span>{value}</span>;
			}

			function Suspender({ suspend }) {
				if (suspend) throw promise;
				return <Child />;
			}

			function Layout({ children }) {
				const [, set] = useState(0);
				updateLayout = () => set(v => v + 1);
				return children;
			}

			const App = ({ suspend }) => (
				<Catcher>
					<Layout>
						<Suspense fallback={<div>Suspended...</div>}>
							<Suspender suspend={suspend} />
						</Suspense>
					</Layout>
				</Catcher>
			);

			render(<App suspend={false} />, scratch);
			expect(scratch.innerHTML).to.equal('<span>0</span>');

			render(<App suspend={true} />, scratch);
			rerender();
			expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

			if (bailout) {
				updateLayout();
				rerender();
				updateLayout();
				rerender();
				expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');
			}

			childThrows = true;
			setValue(1);
			rerender();
			expect(scratch.innerHTML).to.equal('<div>Catcher did catch: child</div>');

			resolve();
			await promise;
			rerender();
			expect(scratch.innerHTML).to.equal('<div>Catcher did catch: child</div>');
		});
	});

	[false, true].forEach(innerBoundary => {
		it(`should route errors from a parked child after its parent suspended on its own update (${innerBoundary ? 'inner' : 'outer'} boundary)`, () => {
			let setValue,
				forceSuspender,
				childThrows = false,
				suspend = false;
			const promise = new Promise(() => {});

			function Child() {
				const [value, set] = useState(0);
				setValue = set;
				if (childThrows) {
					childThrows = false;
					throw new Error('child');
				}
				return <span>{value}</span>;
			}

			class Suspender extends Component {
				render() {
					forceSuspender = () => this.forceUpdate();
					if (suspend) throw promise;
					return <Child />;
				}
			}

			const suspender = innerBoundary ? (
				<Catcher>
					<Suspender />
				</Catcher>
			) : (
				<Suspender />
			);
			const boundary = (
				<Suspense fallback={<div>Suspended...</div>}>{suspender}</Suspense>
			);
			render(innerBoundary ? boundary : <Catcher>{boundary}</Catcher>, scratch);
			expect(scratch.innerHTML).to.equal('<span>0</span>');

			suspend = true;
			forceSuspender();
			rerender();
			expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

			const didCatch = vi.spyOn(Catcher.prototype, 'componentDidCatch');
			childThrows = true;
			setValue(1);
			expect(() => rerender()).not.to.throw();
			expect(didCatch).toHaveBeenCalledOnce();
			expect(didCatch.mock.calls[0][0].message).to.equal('child');
			if (!innerBoundary) {
				expect(scratch.innerHTML).to.equal(
					'<div>Catcher did catch: child</div>'
				);
			}
			didCatch.mockRestore();
		});
	});

	[
		['changes its root element', v => (v ? <p>b</p> : <span>a</span>)],
		['goes from null to DOM', v => (v ? <p>b</p> : null)]
	].forEach(([name, view]) => {
		it(`should keep DOM of a parked sibling that ${name} in the parked subtree`, async () => {
			let resolve, setB, forceSuspender;
			const promise = new Promise(r => (resolve = r));
			let suspend = false;

			class Suspender extends Component {
				render() {
					forceSuspender = () => this.forceUpdate();
					if (suspend) throw promise;
					return <i>s</i>;
				}
			}

			function B() {
				const [v, set] = useState(false);
				setB = set;
				return view(v);
			}

			render(
				<div>
					<Suspense fallback={<div>Suspended...</div>}>
						<Suspender />
						<B />
					</Suspense>
					<footer />
				</div>,
				scratch
			);

			suspend = true;
			forceSuspender();
			rerender();
			expect(scratch.innerHTML).to.equal(
				'<div><div>Suspended...</div><footer></footer></div>'
			);

			setB(true);
			rerender();
			expect(scratch.innerHTML).to.equal(
				'<div><div>Suspended...</div><footer></footer></div>'
			);

			suspend = false;
			resolve();
			await promise;
			rerender();
			expect(scratch.innerHTML).to.equal(
				'<div><i>s</i><p>b</p><footer></footer></div>'
			);
		});
	});

	it('should reveal a parked subtree after its boundary bailed out', async () => {
		let resolve, updateLayout;
		const promise = new Promise(r => (resolve = r));
		let suspend = false;

		function Suspender() {
			if (suspend) throw promise;
			return <span>content</span>;
		}

		function Layout({ children }) {
			const [, set] = useState(0);
			updateLayout = () => set(v => v + 1);
			return children;
		}

		let forceSuspender;
		class Wrapper extends Component {
			render() {
				forceSuspender = () => this.forceUpdate();
				return <Suspender />;
			}
		}

		render(
			<Layout>
				<Suspense fallback={<div>Suspended...</div>}>
					<Wrapper />
				</Suspense>
			</Layout>,
			scratch
		);
		expect(scratch.innerHTML).to.equal('<span>content</span>');

		suspend = true;
		forceSuspender();
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		updateLayout();
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		suspend = false;
		resolve();
		await promise;
		rerender();
		expect(scratch.innerHTML).to.equal('<span>content</span>');

		updateLayout();
		rerender();
		forceSuspender();
		rerender();
		expect(scratch.innerHTML).to.equal('<span>content</span>');
	});

	it('should call componentWillUnmount on a suspended component', () => {
		const cWUSpy = vi.fn();

		// eslint-disable-next-line react/require-render-return
		class Suspender extends Component {
			constructor(props) {
				super(props);
				this.state = { promise: new Promise(() => {}) };
				if (typeof props.ref === 'function') {
					props.ref(this);
				} else if (props.ref) {
					props.ref.current = this;
				}
			}
			render() {
				throw this.state.promise;
			}
		}

		Suspender.prototype.componentWillUnmount = cWUSpy;

		/** @type {() => void} */
		let hide;

		let suspender = null;
		let suspenderRef = s => {
			// skip null values as we want to keep the ref even after unmount
			if (s) {
				suspender = s;
			}
		};

		class Conditional extends Component {
			constructor(props) {
				super(props);
				this.state = { show: true };

				hide = () => {
					this.setState({ show: false });
				};
			}

			render(props, { show }) {
				return (
					<div>
						conditional {show ? 'show' : 'hide'}
						{show && <Suspender ref={suspenderRef} />}
					</div>
				);
			}
		}

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Conditional />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`<div>conditional show</div>`);
		expect(cWUSpy).not.toHaveBeenCalled();

		hide();
		rerender();

		expect(cWUSpy).toHaveBeenCalledOnce();
		expect(suspender).not.to.be.undefined;
		expect(suspender).not.to.be.null;
		expect(cWUSpy.mock.contexts[0]).to.eql(suspender);
		expect(scratch.innerHTML).to.eql(`<div>conditional hide</div>`);
	});

	it('should support sCU=false when un-suspending', () => {
		// See #2176 #2125
		const [Suspender, suspend] = createSuspender(() => <div>Hello</div>);

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				Text
				{/* Adding a <div> here will make things work... */}
				<Suspender />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.eql(`Text<div>Hello</div>`);

		const [resolve] = suspend();
		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		Suspender.prototype.shouldComponentUpdate = () => false;

		return resolve(() => <div>Hello 2</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`Text<div>Hello 2</div>`);
		});
	});

	// TODO: Revisit later. Consider using an "options.commit" plugin to detect
	// when a suspended component has rerendered and trigger a rerender on the
	// parent Suspense
	it.skip('should allow suspended children to update', () => {
		const log = [];
		class Logger extends Component {
			constructor(props) {
				super(props);
				log.push('construct');
			}

			render({ children }) {
				log.push('render');
				return children;
			}
		}

		/** @type {Suspender} */
		let suspender;
		class Suspender extends Component {
			constructor(props) {
				super(props);
				this.state = { promise: new Promise(() => {}) };
				suspender = this;
			}

			unsuspend() {
				this.setState({ promise: null });
			}

			render() {
				if (this.state.promise) {
					throw this.state.promise;
				}

				return <div>Suspender un-suspended</div>;
			}
		}

		render(
			<section>
				<Suspense fallback={<div>fallback</div>}>
					<Suspender />
					<Logger />
				</Suspense>
			</section>,
			scratch
		);

		expect(log).to.eql(['construct', 'render']);
		expect(scratch.innerHTML).to.eql('<section></section>');

		// this rerender is needed because of Suspense issuing a forceUpdate itself
		rerender();
		expect(scratch.innerHTML).to.eql('<section><div>fallback</div></section>');

		suspender.unsuspend();

		rerender();

		expect(log).to.eql(['construct', 'render', 'render']);
		expect(scratch.innerHTML).to.eql(
			'<section><div>Suspender un-suspended</div></section>'
		);
	});

	// TODO: Revisit later. Consider using an "options.commit" plugin to detect
	// when a suspended component has rerendered and trigger a rerender on the
	// parent Suspense
	it.skip('should allow multiple suspended children to update', () => {
		function createSuspender() {
			let suspender;
			class Suspender extends Component {
				constructor(props) {
					super(props);
					this.state = { promise: new Promise(() => {}) };
					suspender = this;
				}

				unsuspend(content) {
					this.setState({ promise: null, content });
				}

				render() {
					if (this.state.promise) {
						throw this.state.promise;
					}

					return this.state.content;
				}
			}
			return [content => suspender.unsuspend(content), Suspender];
		}

		const [unsuspender1, Suspender1] = createSuspender();
		const [unsuspender2, Suspender2] = createSuspender();

		render(
			<section>
				<Suspense fallback={<div>fallback</div>}>
					<Suspender1 />
					<div>
						<Suspender2 />
					</div>
				</Suspense>
			</section>,
			scratch
		);

		expect(scratch.innerHTML).to.eql('<section><div></div></section>');

		// this rerender is needed because of Suspense issuing a forceUpdate itself
		rerender();
		expect(scratch.innerHTML).to.eql('<section><div>fallback</div></section>');

		unsuspender1(
			<>
				<div>Suspender un-suspended 1</div>
				<div>Suspender un-suspended 2</div>
			</>
		);

		rerender();
		expect(scratch.innerHTML).to.eql('<section><div>fallback</div></section>');

		unsuspender2(<div>Suspender 2</div>);

		rerender();
		expect(scratch.innerHTML).to.eql(
			'<section><div>Suspender un-suspended 1</div><div>Suspender un-suspended 2</div><div><div>Suspender 2</div></div></section>'
		);
	});

	// TODO: Revisit later. Consider using an "options.commit" plugin to detect
	// when a suspended component has rerendered and trigger a rerender on the
	// parent Suspense
	it.skip('should allow suspended children children to update', () => {
		function Suspender({ promise, content }) {
			if (promise) {
				throw promise;
			}
			return content;
		}

		/** @type {Component} */
		let parent;
		class Parent extends Component {
			constructor(props) {
				super(props);
				this.state = { promise: new Promise(() => {}), condition: true };
				parent = this;
			}

			render() {
				const { condition, promise, content } = this.state;
				if (condition) {
					return <Suspender promise={promise} content={content} />;
				}
				return <div>Parent</div>;
			}
		}

		render(
			<section>
				<Suspense fallback={<div>fallback</div>}>
					<Parent />
				</Suspense>
			</section>,
			scratch
		);

		expect(scratch.innerHTML).to.eql('<section></section>');

		// this rerender is needed because of Suspense issuing a forceUpdate itself
		rerender();
		expect(scratch.innerHTML).to.eql('<section><div>fallback</div></section>');

		// hide the <Suspender /> thus unsuspends
		parent.setState({ condition: false });

		rerender();
		expect(scratch.innerHTML).to.eql('<section><div>Parent</div></section>');

		// show the <Suspender /> thus re-suspends
		parent.setState({ condition: true });
		rerender();

		expect(scratch.innerHTML).to.eql('<section><div>fallback</div></section>');

		// update state so that <Suspender /> no longer suspends
		parent.setState({ promise: null, content: <div>Content</div> });
		rerender();

		expect(scratch.innerHTML).to.eql('<section><div>Content</div></section>');

		// hide the <Suspender /> again
		parent.setState({ condition: false });
		rerender();

		expect(scratch.innerHTML).to.eql('<section><div>Parent</div></section>');
	});

	it('should render delayed lazy components through components using shouldComponentUpdate', () => {
		const [Suspender1, suspend1] = createSuspender(() => <i>1</i>);
		const [Suspender2, suspend2] = createSuspender(() => <i>2</i>);

		class Blocker extends Component {
			shouldComponentUpdate() {
				return false;
			}
			render(props) {
				return (
					<b>
						<i>a</i>
						{props.children}
						<i>d</i>
					</b>
				);
			}
		}

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Blocker>
					<Suspender1 />
					<Suspender2 />
				</Blocker>
			</Suspense>,
			scratch
		);
		expect(scratch.innerHTML).to.equal(
			'<b><i>a</i><i>1</i><i>2</i><i>d</i></b>'
		);

		const [resolve1] = suspend1();
		const [resolve2] = suspend2();
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		return resolve1(() => <i>b</i>)
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

				return resolve2(() => <i>c</i>);
			})
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal(
					'<b><i>a</i><i>b</i><i>c</i><i>d</i></b>'
				);
			});
	});

	it('should render initially lazy components through components using shouldComponentUpdate', () => {
		const [Lazy1, resolve1] = createLazy();
		const [Lazy2, resolve2] = createLazy();

		class Blocker extends Component {
			shouldComponentUpdate() {
				return false;
			}
			render(props) {
				return (
					<b>
						<i>a</i>
						{props.children}
						<i>d</i>
					</b>
				);
			}
		}

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<Blocker>
					<Lazy1 />
					<Lazy2 />
				</Blocker>
			</Suspense>,
			scratch
		);
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		return resolve1(() => <i>b</i>)
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

				return resolve2(() => <i>c</i>);
			})
			.then(() => {
				rerender();
				expect(scratch.innerHTML).to.equal(
					'<b><i>a</i><i>b</i><i>c</i><i>d</i></b>'
				);
			});
	});

	it('should render initially lazy components through createContext', () => {
		const ctx = createContext(null);
		const [Lazy, resolve] = createLazy();

		const suspense = (
			<Suspense fallback={<div>Suspended...</div>}>
				<ctx.Provider value="123">
					<ctx.Consumer>{value => <Lazy value={value} />}</ctx.Consumer>
				</ctx.Provider>
			</Suspense>
		);

		render(suspense, scratch);
		rerender();
		expect(scratch.innerHTML).to.equal(`<div>Suspended...</div>`);

		return resolve(props => <div>{props.value}</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`<div>123</div>`);
		});
	});

	it('should render delayed lazy components through createContext', () => {
		const ctx = createContext(null);
		const [Suspender, suspend] = createSuspender(({ value }) => (
			<span>{value}</span>
		));

		const suspense = (
			<Suspense fallback={<div>Suspended...</div>}>
				<ctx.Provider value="123">
					<ctx.Consumer>{value => <Suspender value={value} />}</ctx.Consumer>
				</ctx.Provider>
			</Suspense>
		);

		render(suspense, scratch);
		expect(scratch.innerHTML).to.equal('<span>123</span>');

		const [resolve] = suspend();
		rerender();
		expect(scratch.innerHTML).to.equal(`<div>Suspended...</div>`);

		return resolve(props => <div>{props.value}</div>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`<div>123</div>`);
		});
	});

	it('should not crash due to suspending a component with useState', () => {
		const [Suspender, suspend] = createSuspender(() => {
			const [state] = useState('hello world');
			return <p>{state}</p>;
		});

		const suspense = (
			<Suspense fallback={<div>Suspended...</div>}>
				<Suspender />
			</Suspense>
		);

		render(suspense, scratch);
		expect(scratch.innerHTML).to.equal('<p>hello world</p>');

		const [resolve] = suspend();
		rerender();
		expect(scratch.innerHTML).to.equal(`<div>Suspended...</div>`);

		return resolve(() => <p>hello new world</p>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.eql(`<p>hello new world</p>`);
		});
	});

	it('should not crash when suspended child updates after unmount', () => {
		let childInstance = null;
		const neverResolvingPromise = new Promise(() => {});

		class ThrowingChild extends Component {
			constructor(props) {
				super(props);
				this.state = { suspend: false, value: 0 };
				childInstance = this;
			}

			render(props, state) {
				if (state.suspend) {
					throw neverResolvingPromise;
				}
				return <div>value:{state.value}</div>;
			}
		}

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<ThrowingChild />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.equal('<div>value:0</div>');

		childInstance.setState({ suspend: true });
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		render(null, scratch);
		expect(scratch.innerHTML).to.equal('');

		childInstance.setState({ value: 1 });
		rerender();

		expect(scratch.innerHTML).to.equal('');
	});

	it('should not crash when suspended child updates after diffed unmount', () => {
		let childInstance = null;
		const neverResolvingPromise = new Promise(() => {});

		class ThrowingChild extends Component {
			constructor(props) {
				super(props);
				this.state = { suspend: false, value: 0 };
				childInstance = this;
			}

			render(props, state) {
				if (state.suspend) {
					throw neverResolvingPromise;
				}
				return <div>value:{state.value}</div>;
			}
		}

		const HelloWorld = () => <p>Hello world</p>;

		let set;
		const App = () => {
			const [show, setShow] = useState(true);
			set = setShow;
			return show ? (
				<Suspense fallback={<div>Suspended...</div>}>
					<ThrowingChild />
				</Suspense>
			) : (
				<HelloWorld />
			);
		};

		render(<App />, scratch);

		expect(scratch.innerHTML).to.equal('<div>value:0</div>');

		childInstance.setState({ suspend: true });
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		set(false);
		rerender();
		expect(scratch.innerHTML).to.equal('<p>Hello world</p>');

		childInstance.setState({ value: 1 });
		rerender();

		expect(scratch.innerHTML).to.equal('<p>Hello world</p>');
	});

	it('should not crash when suspended child resolves after unmount', async () => {
		let childInstance = null,
			res;
		const neverResolvingPromise = new Promise(r => {
			res = r;
		});

		class ThrowingChild extends Component {
			constructor(props) {
				super(props);
				this.state = { suspend: false, value: 0 };
				childInstance = this;
			}

			render(props, state) {
				if (state.suspend) {
					throw neverResolvingPromise;
				}
				return <div>value:{state.value}</div>;
			}
		}

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<ThrowingChild />
			</Suspense>,
			scratch
		);

		expect(scratch.innerHTML).to.equal('<div>value:0</div>');

		childInstance.setState({ suspend: true });
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		render(null, scratch);
		expect(scratch.innerHTML).to.equal('');

		res();
		return neverResolvingPromise.then(() => {
			rerender();
			expect(scratch.innerHTML).to.equal('');
		});
	});

	it('should not crash when suspended child resolves after diffed unmount', async () => {
		let childInstance = null,
			res;
		const neverResolvingPromise = new Promise(r => {
			res = r;
		});

		class ThrowingChild extends Component {
			constructor(props) {
				super(props);
				this.state = { suspend: false, value: 0 };
				childInstance = this;
			}

			render(props, state) {
				if (state.suspend) {
					throw neverResolvingPromise;
				}
				return <div>value:{state.value}</div>;
			}
		}

		const HelloWorld = () => <p>Hello world</p>;

		let set;
		const App = () => {
			const [show, setShow] = useState(true);
			set = setShow;
			return show ? (
				<Suspense fallback={<div>Suspended...</div>}>
					<ThrowingChild />
				</Suspense>
			) : (
				<HelloWorld />
			);
		};

		render(<App />, scratch);

		expect(scratch.innerHTML).to.equal('<div>value:0</div>');

		childInstance.setState({ suspend: true });
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		set(false);
		rerender();
		expect(scratch.innerHTML).to.equal('<p>Hello world</p>');

		res();
		return neverResolvingPromise.then(() => {
			rerender();
			expect(scratch.innerHTML).to.equal('<p>Hello world</p>');
		});
	});

	it('should not crash when suspense promise resolves after unmount', () => {
		let resolve;
		const promise = new Promise(r => {
			resolve = r;
		});

		class ThrowingChild extends Component {
			render() {
				throw promise;
			}
		}

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<ThrowingChild />
			</Suspense>,
			scratch
		);
		rerender();

		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		render(null, scratch);
		expect(scratch.innerHTML).to.equal('');

		resolve();

		return promise.then(() => {
			rerender();
			expect(scratch.innerHTML).to.equal('');
		});
	});

	it('should not crash when useContext is used in a suspending component', () => {
		const TestContext = createContext('default');
		let resolve;
		let shouldSuspend = false;
		const promise = new Promise(r => {
			resolve = r;
		});

		function ContextUser() {
			const value = React.useContext(TestContext);
			if (shouldSuspend) {
				throw promise;
			}
			return <div>Context: {value}</div>;
		}

		render(
			<TestContext.Provider value="test-value">
				<Suspense fallback={<div>Suspended...</div>}>
					<ContextUser />
				</Suspense>
			</TestContext.Provider>,
			scratch
		);

		expect(scratch.innerHTML).to.equal('<div>Context: test-value</div>');

		shouldSuspend = true;
		render(
			<TestContext.Provider value="test-value">
				<Suspense fallback={<div>Suspended...</div>}>
					<ContextUser />
				</Suspense>
			</TestContext.Provider>,
			scratch
		);
		rerender();

		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		shouldSuspend = false;
		resolve();

		return promise.then(() => {
			rerender();
			expect(scratch.innerHTML).to.equal('<div>Context: test-value</div>');
		});
	});

	it('should not crash if fallback has same DOM as suspended nodes', () => {
		const [Lazy, resolveLazy] = createLazy();

		const App = () => {
			const [, setTest] = useState(false);
			useLayoutEffect(() => setTest(true), []);

			return (
				<Suspense fallback={<div />}>
					<div>
						<Lazy />
					</div>
				</Suspense>
			);
		};

		render(<App />, scratch);
		expect(scratch.innerHTML).to.equal('<div></div>');
		rerender();

		return resolveLazy(() => <p>hello world</p>).then(() => {
			rerender();
			expect(scratch.innerHTML).to.equal('<div><p>hello world</p></div>');
		});
	});

	it('should re-execute descendant memoed component effect when lazy boundary resolves', async () => {
		const MemodComp = memo(() => {
			const [state, setState] = useState('Memod effect not executed');
			useEffect(() => {
				setState('Memod effect executed');
			}, []);
			return <span>{state}</span>;
		});

		const NormalComp = () => {
			const [state, setState] = useState('effect not executed');
			useEffect(() => {
				setState('effect executed');
			}, []);
			return <span>{state}</span>;
		};

		/** @type {() => Promise<void>} */
		let resolve;
		const LazyComp = lazy(() => {
			const p = new Promise(res => {
				resolve = () => {
					res({ default: NormalComp });
					return p;
				};
			});

			return p;
		});

		render(
			<Suspense fallback={<div>Suspended...</div>}>
				<div>
					<MemodComp />
					<LazyComp />
				</div>
			</Suspense>,
			scratch
		);

		rerender();

		expect(scratch.innerHTML).to.eql(`<div>Suspended...</div>`);

		await resolve();

		await act(() => rerender());

		return expect(scratch.innerHTML).to.eql(
			`<div><span>Memod effect executed</span><span>effect executed</span></div>`
		);
	});

	it('should not schedule renders for setState on suspended component', async () => {
		let suspenderSetState;
		let renderCount = 0;

		class Suspender extends Component {
			constructor(props) {
				super(props);
				this.state = { count: 0 };
				suspenderSetState = this.setState.bind(this);
			}

			render(props, state) {
				renderCount++;
				if (props.suspend && !props.resolved) {
					throw props.promise;
				}
				return <div>Count: {state.count}</div>;
			}
		}

		let resolve;
		const promise = new Promise(r => {
			resolve = r;
		});

		act(() => {
			render(
				<Suspense fallback={<div>Loading...</div>}>
					<Suspender suspend={true} resolved={false} promise={promise} />
				</Suspense>,
				scratch
			);
		});

		rerender();

		expect(scratch.innerHTML).to.equal('<div>Loading...</div>');
		const renderCountAfterSuspend = renderCount;

		// Call setState on the suspended component multiple times
		suspenderSetState({ count: 1 });
		suspenderSetState({ count: 2 });
		suspenderSetState({ count: 3 });
		rerender();

		// Render count should not have increased - setState should not trigger re-renders while suspended
		expect(renderCount).to.equal(renderCountAfterSuspend);
		expect(scratch.innerHTML).to.equal('<div>Loading...</div>');

		// Resolve the suspension
		resolve();
		await promise;

		render(
			<Suspense fallback={<div>Loading...</div>}>
				<Suspender suspend={false} resolved={true} promise={promise} />
			</Suspense>,
			scratch
		);
		rerender();

		// After resolving, the state should have been buffered and applied
		expect(scratch.innerHTML).to.equal('<div>Count: 3</div>');
	});

	it('should not schedule renders for forceUpdate on suspended component', () => {
		let suspenderForceUpdate;
		let renderCount = 0;

		class Suspender extends Component {
			constructor(props) {
				super(props);
				suspenderForceUpdate = this.forceUpdate.bind(this);
			}

			render(props) {
				renderCount++;
				if (props.suspend && !props.resolved) {
					throw props.promise;
				}
				return <div>Rendered {renderCount} times</div>;
			}
		}

		const promise = new Promise(() => {});

		act(() => {
			render(
				<Suspense fallback={<div>Loading...</div>}>
					<Suspender suspend={true} resolved={false} promise={promise} />
				</Suspense>,
				scratch
			);
		});

		rerender();

		expect(scratch.innerHTML).to.equal('<div>Loading...</div>');
		const renderCountAfterSuspend = renderCount;

		// Call forceUpdate on the suspended component
		suspenderForceUpdate();
		suspenderForceUpdate();
		rerender();

		// Render count should not have increased
		expect(renderCount).to.equal(renderCountAfterSuspend);
		expect(scratch.innerHTML).to.equal('<div>Loading...</div>');
	});

	it('should detach DOM refs while parked and attach them again on reveal', async () => {
		const [Suspender, suspend] = createSuspender(() => <p>content</p>);
		const ref = createRef();
		render(
			<Suspense fallback={<div>fallback</div>}>
				<b ref={ref}>host</b>
				<Suspender />
			</Suspense>,
			scratch
		);
		const host = scratch.firstChild;
		expect(ref.current).to.equal(host);

		const [resolve] = suspend();
		rerender();
		expect(scratch.innerHTML).to.equal('<div>fallback</div>');
		expect(ref.current).to.equal(null);

		await resolve(() => <p>resolved</p>);
		rerender();
		expect(scratch.innerHTML).to.equal('<b>host</b><p>resolved</p>');
		expect(scratch.firstChild).to.equal(host);
		expect(ref.current).to.equal(host);
	});

	it('should call a ref cleanup once when parked and once more on unmount', async () => {
		const [Suspender, suspend] = createSuspender(() => <p>content</p>);
		const log = [];
		const ref = el => {
			log.push('ref ' + el.textContent);
			return () => log.push('cleanup ' + el.textContent);
		};
		render(
			<Suspense fallback={<div>fallback</div>}>
				<b ref={ref}>host</b>
				<Suspender />
			</Suspense>,
			scratch
		);

		const [resolve] = suspend();
		rerender();
		expect(log).to.deep.equal(['ref host', 'cleanup host']);

		await resolve(() => <p>resolved</p>);
		rerender();
		expect(log).to.deep.equal(['ref host', 'cleanup host', 'ref host']);

		render(null, scratch);
		expect(log).to.deep.equal([
			'ref host',
			'cleanup host',
			'ref host',
			'cleanup host'
		]);
	});

	it('should not detach a parked ref again when it changes before the reveal', async () => {
		const [Suspender, suspend] = createSuspender(() => <p>content</p>);
		const log = [];
		let update;
		function App() {
			const [n, setN] = useState(0);
			update = setN;
			return (
				<Suspense fallback={<div>fallback</div>}>
					<b
						ref={el => {
							log.push('ref ' + n + ' ' + el.textContent);
							return () => log.push('cleanup ' + n);
						}}
					>
						host
					</b>
					<Suspender />
				</Suspense>
			);
		}
		render(<App />, scratch);

		const [resolve] = suspend();
		rerender();
		update(1);
		rerender();
		expect(log).to.deep.equal(['ref 0 host', 'cleanup 0']);

		await resolve(() => <p>resolved</p>);
		rerender();
		expect(log).to.deep.equal(['ref 0 host', 'cleanup 0', 'ref 1 host']);
	});

	it('should not detach a parked ref again when its element is removed', async () => {
		const [Suspender, suspend] = createSuspender(() => <p>content</p>);
		const log = [];
		const ref = el => {
			log.push('ref ' + el.textContent);
			return () => log.push('cleanup ' + el.textContent);
		};
		function App({ show }) {
			return (
				<Suspense fallback={<div>fallback</div>}>
					{show && <b ref={ref}>host</b>}
					<Suspender />
				</Suspense>
			);
		}
		render(<App show />, scratch);

		const [resolve] = suspend();
		rerender();
		render(<App show={false} />, scratch);
		await resolve(() => <p>resolved</p>);
		rerender();
		expect(log).to.deep.equal(['ref host', 'cleanup host']);
	});

	it('should not run a child ref cleanup for a parked class ref', async () => {
		const [Suspender, suspend] = createSuspender(() => <p>content</p>);
		const log = [];
		const classRef = () => {
			log.push('ref class');
			return () => log.push('cleanup class');
		};
		const hostRef = () => {
			log.push('ref host');
			return () => log.push('cleanup host');
		};
		class Host extends Component {
			render() {
				return <b ref={hostRef}>host</b>;
			}
		}
		render(
			<Suspense fallback={<div>fallback</div>}>
				<Host ref={classRef} />
				<Suspender />
			</Suspense>,
			scratch
		);

		const [resolve] = suspend();
		rerender();
		expect(log).to.deep.equal(['ref host', 'ref class', 'cleanup host']);

		await resolve(() => <p>resolved</p>);
		rerender();
		render(null, scratch);
		expect(log).to.deep.equal([
			'ref host',
			'ref class',
			'cleanup host',
			'ref host',
			'cleanup class',
			'cleanup host'
		]);
	});

	it('should unmount a parked subtree when the boundary unmounts', () => {
		const [Suspender, suspend] = createSuspender(() => <p>content</p>);
		const log = [];
		let host;
		class Host extends Component {
			componentDidMount() {
				host = this;
			}
			componentWillUnmount() {
				log.push('unmount');
			}
			render() {
				log.push('render');
				return <b>host</b>;
			}
		}
		const ref = () => {
			log.push('ref');
			return () => log.push('cleanup');
		};
		render(
			<Suspense fallback={<div>fallback</div>}>
				<Host ref={ref} />
				<Suspender />
			</Suspense>,
			scratch
		);

		suspend();
		rerender();
		expect(log).to.deep.equal(['render', 'ref']);

		render(null, scratch);
		expect(log).to.deep.equal(['render', 'ref', 'cleanup', 'unmount']);

		host.forceUpdate();
		rerender();
		expect(log).to.deep.equal(['render', 'ref', 'cleanup', 'unmount']);
	});

	it('should unmount each instance once when the boundary suspends during a parent update', () => {
		const [Lazy] = createLazy();
		const log = [];
		let id = 0;
		class Host extends Component {
			componentDidMount() {
				this.id = ++id;
				log.push('mount ' + this.id);
			}
			componentWillUnmount() {
				log.push('unmount ' + this.id);
			}
			render() {
				return <b>host</b>;
			}
		}
		function App() {
			const [, update] = useState(false);
			useLayoutEffect(() => update(true), []);
			return (
				<Suspense fallback={<div>fallback</div>}>
					<Host />
					<Lazy />
				</Suspense>
			);
		}

		render(<App />, scratch);
		rerender();
		expect(scratch.innerHTML).to.equal('<div>fallback</div>');
		expect(log).to.deep.equal(['mount 1', 'unmount 1', 'mount 2']);

		render(null, scratch);
		expect(log).to.deep.equal(['mount 1', 'unmount 1', 'mount 2', 'unmount 2']);
	});

	it('should bubble events through listeners revealed after re-suspending', async () => {
		const outer = vi.fn(),
			inner = vi.fn();
		const [Lazy, resolve] = createLazy();
		let setChild;
		function App() {
			const [child, setChildInternal] = useState(<Lazy />);
			setChild = setChildInternal;
			return (
				<Suspense fallback={<div>fallback</div>}>
					<div onClick={outer}>
						<button onClick={inner}>x</button>
					</div>
					{child}
				</Suspense>
			);
		}

		render(<App />, scratch);
		rerender();
		await resolve(() => <div>b1</div>);
		rerender();

		const [Lazy2, resolve2] = createLazy();
		setChild(<Lazy2 />);
		rerender();
		expect(scratch.textContent).to.contain('fallback');
		await resolve2(() => <div>b2</div>);
		rerender();

		const errors = [];
		const onError = e => {
			errors.push(String(e.error || e.message));
			e.preventDefault();
		};
		window.addEventListener('error', onError);
		try {
			scratch
				.querySelector('button')
				.dispatchEvent(new Event('click', { bubbles: true }));
		} finally {
			window.removeEventListener('error', onError);
		}
		expect(errors).to.deep.equal([]);
		expect(inner).toHaveBeenCalledOnce();
		expect(outer).toHaveBeenCalledOnce();
	});

	describe('portals', () => {
		/** @type {HTMLDivElement} */
		let portalRoot;

		beforeEach(() => {
			portalRoot = document.createElement('div');
			document.body.appendChild(portalRoot);
		});

		afterEach(() => {
			portalRoot.remove();
		});

		it('should hide and restore a portal sibling of a suspender', async () => {
			const [Suspender, suspend] = createSuspender(() => <p>content</p>);
			render(
				<Suspense fallback={<div>fallback</div>}>
					<Suspender />
					{createPortal(<span>portal</span>, portalRoot)}
				</Suspense>,
				scratch
			);
			expect(scratch.innerHTML).to.equal('<p>content</p>');
			expect(portalRoot.innerHTML).to.equal('<span>portal</span>');
			const portalDom = portalRoot.firstChild;

			const [resolve] = suspend();
			rerender();
			expect(scratch.innerHTML).to.equal('<div>fallback</div>');
			expect(portalRoot.innerHTML).to.equal('');

			await resolve(() => <p>resolved</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<p>resolved</p>');
			expect(portalRoot.innerHTML).to.equal('<span>portal</span>');
			expect(portalRoot.firstChild).to.equal(portalDom);
		});

		it('should hide and restore a portal whose child suspends', async () => {
			const [Suspender, suspend] = createSuspender(() => <p>content</p>);
			render(
				<Suspense fallback={<div>fallback</div>}>
					<b>host</b>
					{createPortal(
						<div>
							<span>portal</span>
							<Suspender />
						</div>,
						portalRoot
					)}
				</Suspense>,
				scratch
			);
			expect(scratch.innerHTML).to.equal('<b>host</b>');
			expect(portalRoot.innerHTML).to.equal(
				'<div><span>portal</span><p>content</p></div>'
			);

			const [resolve] = suspend();
			rerender();
			expect(scratch.innerHTML).to.equal('<div>fallback</div>');
			expect(portalRoot.innerHTML).to.equal('');

			await resolve(() => <p>resolved</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<b>host</b>');
			expect(portalRoot.innerHTML).to.equal(
				'<div><span>portal</span><p>resolved</p></div>'
			);
		});

		it('should restore a portal nested in a host element and keep updating it', async () => {
			const [Suspender, suspend] = createSuspender(() => <p>content</p>);
			let update;
			function Counter() {
				const [n, setN] = useState(0);
				update = () => setN(n => n + 1);
				return <i>{n}</i>;
			}
			render(
				<Suspense fallback={<div>fallback</div>}>
					<section>
						<Suspender />
						{createPortal(<Counter />, portalRoot)}
					</section>
				</Suspense>,
				scratch
			);
			expect(portalRoot.innerHTML).to.equal('<i>0</i>');

			const [resolve] = suspend();
			rerender();
			expect(scratch.innerHTML).to.equal('<div>fallback</div>');
			expect(portalRoot.innerHTML).to.equal('');

			await resolve(() => <p>resolved</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<section><p>resolved</p></section>');
			expect(portalRoot.innerHTML).to.equal('<i>0</i>');

			update();
			rerender();
			expect(portalRoot.innerHTML).to.equal('<i>1</i>');
		});
	});

	describe('unmounting a suspender while a sibling is pending', () => {
		let setShow, setOn, setKey;
		const Box = ({ children }) => {
			const [show, set] = useState(true);
			setShow = set;
			return <div>{show ? children : null}</div>;
		};

		it('should not re-render a resolved suspender unmounted before the boundary completes', async () => {
			const [LazyA, resolveA] = createLazy();
			const [LazyB, resolveB] = createLazy();
			render(
				<Suspense fallback={<i>…</i>}>
					<Box>
						<LazyA />
					</Box>
					<LazyB />
				</Suspense>,
				scratch
			);
			rerender();
			expect(scratch.innerHTML).to.equal('<i>…</i>');

			await resolveA(() => <p>a</p>);
			rerender();
			setShow(false);
			rerender();
			expect(scratch.innerHTML).to.equal('<i>…</i>');

			await resolveB(() => <p>b</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<div></div><p>b</p>');
		});

		it('should not re-render a pending suspender unmounted before the boundary completes', async () => {
			const [LazyA, resolveA] = createLazy();
			const [LazyB, resolveB] = createLazy();
			render(
				<Suspense fallback={<i>…</i>}>
					<Box>
						<LazyA />
					</Box>
					<LazyB />
				</Suspense>,
				scratch
			);
			rerender();
			setShow(false);
			rerender();
			expect(scratch.innerHTML).to.equal('<i>…</i>');

			await resolveB(() => <p>b</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<div></div><p>b</p>');

			await resolveA(() => <p>a</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<div></div><p>b</p>');
			setShow(true);
			rerender();
			expect(scratch.innerHTML).to.equal('<div><p>a</p></div><p>b</p>');
		});

		it('should complete the boundary when the last pending suspender unmounts', async () => {
			const [LazyA, resolveA] = createLazy();
			const [LazyB, resolveB] = createLazy();
			render(
				<Suspense fallback={<i>…</i>}>
					<Box>
						<LazyA />
					</Box>
					<LazyB />
				</Suspense>,
				scratch
			);
			rerender();
			await resolveB(() => <p>b</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<i>…</i>');
			setShow(false);
			rerender();
			expect(scratch.innerHTML).to.equal('<div></div><p>b</p>');

			await resolveA(() => <p>a</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<div></div><p>b</p>');
		});

		it('should not re-render an unmounted suspender when suspending on update', async () => {
			const [LazyA, resolveA] = createLazy();
			const [LazyB, resolveB] = createLazy();
			const App = () => {
				const [on, set] = useState(false);
				setOn = set;
				return (
					<Suspense fallback={<i>…</i>}>
						<Box>{on && <LazyA />}</Box>
						{on && <LazyB />}
					</Suspense>
				);
			};
			render(<App />, scratch);
			expect(scratch.innerHTML).to.equal('<div></div>');

			setOn(true);
			rerender();
			expect(scratch.innerHTML).to.equal('<i>…</i>');

			await resolveA(() => <p>a</p>);
			rerender();
			setShow(false);
			rerender();
			expect(scratch.innerHTML).to.equal('<i>…</i>');

			await resolveB(() => <p>b</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<div></div><p>b</p>');
		});

		it('should not re-render a mounted component that re-suspended and was unmounted', async () => {
			let suspendA = false,
				suspendB = false,
				resolveA,
				resolveB,
				setA,
				setB;
			const promiseA = new Promise(r => (resolveA = r));
			const promiseB = new Promise(r => (resolveB = r));
			const A = () => {
				const [n, set] = useState(0);
				setA = set;
				if (suspendA) throw promiseA;
				return <p>a{n}</p>;
			};
			const B = () => {
				const [n, set] = useState(0);
				setB = set;
				if (suspendB) throw promiseB;
				return <p>b{n}</p>;
			};
			render(
				<Suspense fallback={<i>…</i>}>
					<Box>
						<A />
					</Box>
					<B />
				</Suspense>,
				scratch
			);
			expect(scratch.innerHTML).to.equal('<div><p>a0</p></div><p>b0</p>');

			suspendA = suspendB = true;
			setA(1);
			setB(1);
			rerender();
			expect(scratch.innerHTML).to.equal('<i>…</i>');

			suspendA = false;
			resolveA();
			await promiseA;
			rerender();
			setShow(false);
			rerender();
			expect(scratch.innerHTML).to.equal('<i>…</i>');

			suspendB = false;
			resolveB();
			await promiseB;
			rerender();
			expect(scratch.innerHTML).to.equal('<div></div><p>b1</p>');
		});

		it('should render a new instance mounted in place of an unmounted suspender', async () => {
			const [LazyA, resolveA] = createLazy();
			const [LazyB, resolveB] = createLazy();
			// Same DOM parent as its sibling: restoring suspenders that live in
			// different DOM parents is a separate issue.
			const Keyed = () => {
				const [key, set] = useState(1);
				setKey = set;
				return <LazyA key={key} />;
			};
			render(
				<Suspense fallback={<i>…</i>}>
					<Keyed />
					<LazyB />
				</Suspense>,
				scratch
			);
			rerender();
			setKey(2);
			rerender();
			expect(scratch.innerHTML).to.equal('<i>…</i>');

			await resolveA(() => <p>a</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<i>…</i>');

			await resolveB(() => <p>b</p>);
			rerender();
			expect(scratch.innerHTML).to.equal('<p>a</p><p>b</p>');
		});
	});

	it('should release context subscriptions of a component that suspends on mount', async () => {
		const Ctx = createContext('a');
		let resolve;
		const promise = new Promise(r => (resolve = r));
		let suspended = true;
		let child;
		function Child() {
			child = this;
			const value = useContext(Ctx);
			if (suspended) throw promise;
			return <div>{value}</div>;
		}

		let setValue, setShow;
		function App() {
			const [value, _setValue] = useState('a');
			const [show, _setShow] = useState(true);
			setValue = _setValue;
			setShow = _setShow;
			return (
				<Ctx.Provider value={value}>
					{show && (
						<Suspense fallback={<div>Suspended...</div>}>
							<Child />
						</Suspense>
					)}
				</Ctx.Provider>
			);
		}

		render(<App />, scratch);
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		suspended = false;
		resolve();
		await promise;
		rerender();
		expect(scratch.innerHTML).to.equal('<div>a</div>');

		act(() => setShow(false));
		expect(scratch.innerHTML).to.equal('');

		const spy = vi.spyOn(child, 'forceUpdate');
		act(() => setValue('b'));
		expect(spy).not.toHaveBeenCalled();
	});

	it('should update a context consumer that was suspended while the value changed', async () => {
		const Ctx = createContext('a');
		let resolve;
		let promise;
		function Child({ suspend }) {
			const value = useContext(Ctx);
			if (suspend && !promise) promise = new Promise(r => (resolve = r));
			if (suspend && promise.pending !== false) throw promise;
			return <div>{value}</div>;
		}

		let setValue, setSuspend;
		function App() {
			const [value, _setValue] = useState('a');
			const [suspend, _setSuspend] = useState(false);
			setValue = _setValue;
			setSuspend = _setSuspend;
			return (
				<Ctx.Provider value={value}>
					<Suspense fallback={<div>Suspended...</div>}>
						<Child suspend={suspend} />
					</Suspense>
				</Ctx.Provider>
			);
		}

		render(<App />, scratch);
		expect(scratch.innerHTML).to.equal('<div>a</div>');

		act(() => setSuspend(true));
		rerender();
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		act(() => setValue('b'));
		expect(scratch.innerHTML).to.equal('<div>Suspended...</div>');

		promise.pending = false;
		resolve();
		await promise;
		rerender();
		expect(scratch.innerHTML).to.equal('<div>b</div>');
	});
});

describe('suspense resuming into existing DOM', () => {
	/** @type {HTMLDivElement} */
	let scratch, rerender;

	beforeEach(() => {
		scratch = setupScratch();
		rerender = setupRerender();
	});

	afterEach(() => {
		teardown(scratch);
	});

	it('should reuse DOM kept while suspended when rendering into a non-empty container', async () => {
		scratch.innerHTML = '<button class="placeholder">placeholder</button>';
		const placeholder = scratch.firstChild;

		const [Lazy, resolve] = createLazy();
		coreRender(
			<Suspense>
				<Lazy />
			</Suspense>,
			scratch
		);
		// Kept until the boundary parks it for the fallback
		expect(scratch.innerHTML).to.equal(
			'<button class="placeholder">placeholder</button>'
		);
		rerender();

		await resolve(() => <button class="real">real</button>);
		rerender();
		expect(scratch.innerHTML).to.equal('<button class="real">real</button>');
		expect(scratch.firstChild).to.equal(placeholder);
	});

	it('should remove DOM kept while suspended that the resumed render does not use', async () => {
		scratch.innerHTML = '<span>placeholder</span>';

		const [Lazy, resolve] = createLazy();
		coreRender(
			<Suspense>
				<Lazy />
			</Suspense>,
			scratch
		);
		expect(scratch.innerHTML).to.equal('<span>placeholder</span>');
		rerender();

		await resolve(() => <div>real</div>);
		rerender();
		expect(scratch.innerHTML).to.equal('<div>real</div>');
	});
});
