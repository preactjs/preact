import { setupRerender } from 'preact/test-utils';
import { createElement, render, hydrate, Component, Fragment } from 'preact';
import { setupScratch, teardown } from '../../_util/helpers';
import { vi, expect } from 'vitest';

describe('Lifecycle methods', () => {
	/* eslint-disable react/display-name */

	/** @type {HTMLDivElement} */
	let scratch;

	/** @type {() => void} */
	let rerender;

	beforeEach(() => {
		scratch = setupScratch();
		rerender = setupRerender();
	});

	afterEach(() => {
		teardown(scratch);
	});

	it('preserves insertion order when a handled error retains children', () => {
		let leaf;
		class Leaf extends Component {
			render() {
				leaf = this;
				return this.state.visible ? <b /> : null;
			}
		}
		function Failer({ fail }) {
			if (fail) throw new Error('render failed');
			return <Leaf />;
		}
		class Gate extends Component {
			shouldComponentUpdate(next) {
				return next.fail !== this.props.fail;
			}
			render() {
				return <Failer fail={this.props.fail} />;
			}
		}
		const gates = [<Gate fail={false} />, <Gate fail />];
		class Boundary extends Component {
			componentDidCatch() {
				this.setState({ handled: true });
			}
			render() {
				return [gates[+this.props.fail], <i />];
			}
		}
		render(<Boundary fail={false} />, scratch);
		render(<Boundary fail />, scratch);
		rerender();
		leaf.setState({ visible: true });
		rerender();
		expect(scratch.innerHTML).to.equal('<b></b><i></i>');
	});

	it('preserves a mounted component and DOM order after derived state threw', () => {
		let failer,
			thrown = false;
		const onError = vi.fn();
		class Failer extends Component {
			static getDerivedStateFromProps(props) {
				if (props.fail && !thrown) {
					thrown = true;
					throw new Error('lifecycle failed');
				}
				return null;
			}
			render() {
				failer = this;
				return this.state.visible ? <b /> : null;
			}
		}
		class Gate extends Component {
			shouldComponentUpdate(next) {
				return next.fail !== this.props.fail;
			}
			render() {
				return <Failer fail={this.props.fail} />;
			}
		}
		const gates = [<Gate fail={false} />, <Gate fail />];
		class Boundary extends Component {
			componentDidCatch(error) {
				onError(error);
				this.setState({ handled: true });
			}
			render() {
				return [gates[+this.props.fail], <i />];
			}
		}
		render(<Boundary fail={false} />, scratch);
		render(<Boundary fail />, scratch);
		rerender();
		failer.setState({ visible: true });
		rerender();
		expect(scratch.innerHTML).to.equal('<b></b><i></i>');

		expect(onError).toHaveBeenCalledTimes(1);
	});

	it('retries incoming props when forceUpdate bypasses a failed SCU', () => {
		let child;
		class Child extends Component {
			shouldComponentUpdate(next) {
				if (next.value === 'new') throw new Error('SCU failed');
				return true;
			}
			render({ value }) {
				child = this;
				return <b>{value}</b>;
			}
		}
		function Gate({ value }) {
			return <Child value={value} />;
		}
		const gates = [<Gate value="old" />, <Gate value="new" />];
		class Boundary extends Component {
			componentDidCatch() {
				this.setState({ handled: true });
			}
			render({ value }) {
				return gates[+(value === 'new')];
			}
		}
		render(<Boundary value="old" />, scratch);
		render(<Boundary value="new" />, scratch);
		rerender();
		expect(scratch.textContent).to.equal('old');
		child.forceUpdate();
		rerender();
		expect(scratch.textContent).to.equal('new');
	});

	it('keeps the mounted instance when contextType lookup throws', () => {
		let child,
			fail = false;
		const scu = vi.fn(() => false);
		class Child extends Component {
			static get contextType() {
				if (fail) {
					fail = false;
					throw new Error('context lookup failed');
				}
				return undefined;
			}
			shouldComponentUpdate() {
				return scu();
			}
			render() {
				child = this;
				return <b>{this.state.count || 0}</b>;
			}
		}
		const Gate = () => <Child />;
		const gates = [<Gate />, <Gate />];
		class Boundary extends Component {
			componentDidCatch() {
				this.setState({ handled: true });
			}
			render({ step }) {
				return gates[step];
			}
		}
		render(<Boundary step={0} />, scratch);
		const original = child;
		fail = true;
		render(<Boundary step={1} />, scratch);
		rerender();
		original.setState({ count: 1 });
		rerender();
		expect(scu).toHaveBeenCalledTimes(1);
		expect(scratch.innerHTML).to.equal('<b>0</b>');
		original.forceUpdate();
		rerender();
		expect(child).to.equal(original);
		expect(scratch.innerHTML).to.equal('<b>1</b>');
	});

	[
		['getDerivedStateFromProps', 'componentWillUpdate'],
		['contextType', 'componentWillUpdate']
	].forEach(([first, second]) => {
		it(`retries the latest props after ${first} and then ${second} threw`, () => {
			let fail, child, setValue;
			const hit = where => {
				if (fail == where) {
					fail = null;
					throw new Error(where);
				}
			};
			class Child extends Component {
				static get contextType() {
					hit('contextType');
					return undefined;
				}
				static getDerivedStateFromProps() {
					hit('getDerivedStateFromProps');
					return null;
				}
				componentWillUpdate() {
					hit('componentWillUpdate');
				}
				render() {
					child = this;
					return <span>{this.props.value}</span>;
				}
			}
			class Outer extends Component {
				constructor(props) {
					super(props);
					this.state = { value: 0 };
					setValue = value => this.setState({ value });
				}
				render() {
					return <Child value={this.state.value} />;
				}
			}
			class Keep extends Component {
				componentDidCatch() {
					this.setState({});
				}
				render() {
					return this.props.children;
				}
			}

			render(
				<Keep>
					<Outer />
				</Keep>,
				scratch
			);
			const original = child;

			fail = first;
			setValue(1);
			rerender();
			expect(scratch.innerHTML).to.equal('<span>0</span>');

			fail = second;
			setValue(2);
			rerender();

			original.forceUpdate();
			rerender();
			expect(scratch.innerHTML).to.equal('<span>2</span>');
			expect(child).to.equal(original);
		});
	});

	describe('#componentDidCatch', () => {
		/** @type {Error} */
		let expectedError;

		/** @type {typeof import('../../../').Component} */
		let ThrowErr;
		class Receiver extends Component {
			componentDidCatch(error) {
				this.setState({ error });
			}

			render() {
				return this.state.error
					? String(this.state.error)
					: this.props.children;
			}
		}

		let thrower;

		vi.spyOn(Receiver.prototype, 'componentDidCatch');
		vi.spyOn(Receiver.prototype, 'render');

		function throwExpectedError() {
			throw (expectedError = new Error('Error!'));
		}

		beforeEach(() => {
			ThrowErr = class ThrowErr extends Component {
				constructor(props) {
					super(props);
					thrower = this;
				}

				componentDidCatch() {
					expect.fail("Throwing component should not catch it's own error.");
				}
				render() {
					return <div>ThrowErr: componentDidCatch</div>;
				}
			};
			vi.spyOn(ThrowErr.prototype, 'componentDidCatch');

			expectedError = undefined;

			Receiver.prototype.componentDidCatch.mockClear();
			Receiver.prototype.render.mockClear();
		});

		afterEach(() => {
			expect(
				ThrowErr.prototype.componentDidCatch,
				"Throwing component should not catch it's own error."
			).not.toHaveBeenCalled();
			thrower = undefined;
		});

		it('should be called when child fails in constructor', () => {
			class ThrowErr extends Component {
				constructor(props, context) {
					super(props, context);
					throwExpectedError();
				}
				componentDidCatch() {
					expect.fail("Throwing component should not catch it's own error");
				}
				render() {
					return <div />;
				}
			}

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			rerender();

			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		// https://github.com/preactjs/preact/issues/1570
		it('should handle double child throws', () => {
			const Child = ({ i }) => {
				throw new Error(`error! ${i}`);
			};

			const fn = () =>
				render(
					<Receiver>
						{[1, 2].map(i => (
							<Child key={i} i={i} />
						))}
					</Receiver>,
					scratch
				);
			expect(fn).to.not.throw();

			rerender();
			expect(scratch.innerHTML).to.equal('Error: error! 2');
		});

		it('should be called when child fails in componentWillMount', () => {
			ThrowErr.prototype.componentWillMount = throwExpectedError;

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when child fails in render', () => {
			ThrowErr.prototype.render = throwExpectedError;

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should discard commit callbacks from a partially rendered subtree', () => {
			let componentDidMount = vi.fn();

			class NullBoundary extends Component {
				componentDidCatch(error) {
					this.setState({ error });
				}

				render() {
					return this.state.error ? null : this.props.children;
				}
			}

			class MountingChild extends Component {
				componentDidMount() {
					componentDidMount();
				}

				render() {
					return null;
				}
			}

			function Parent() {
				return [
					<MountingChild />,
					// Throw from diffing after MountingChild has queued its mount
					// callback, but before Parent has completed rendering.
					createElement('div', { 'bad name': 'x' })
				];
			}

			render(
				<NullBoundary>
					<Parent />
				</NullBoundary>,
				scratch
			);

			expect(componentDidMount).not.toHaveBeenCalled();
			rerender();
			expect(componentDidMount).not.toHaveBeenCalled();
			expect(scratch.innerHTML).to.equal('');
		});

		it('should clean up pending updates in a partially rendered subtree when rendering null', () => {
			let child;
			let childRenders = 0;
			let componentDidMount = vi.fn();

			class NullBoundary extends Component {
				componentDidCatch(error) {
					this.setState({ error });
				}

				render() {
					return this.state.error ? null : this.props.children;
				}
			}

			class NullChild extends Component {
				constructor(props) {
					super(props);
					child = this;
				}

				componentDidMount() {
					componentDidMount();
				}

				render() {
					childRenders++;
					if (!this.state.tick) this.setState({ tick: 1 });
					return null;
				}
			}

			function Parent() {
				return [
					<NullChild />,
					// Throw from diffing after NullChild has been diffed, but before
					// Parent has completed rendering its children.
					createElement('div', { 'bad name': 'x' })
				];
			}

			render(
				<NullBoundary>
					<Parent />
				</NullBoundary>,
				scratch
			);

			expect(childRenders).to.equal(1);
			expect(scratch.innerHTML).to.equal('');
			expect(() => rerender()).not.to.throw();
			expect(childRenders).to.equal(1);
			expect(componentDidMount).not.toHaveBeenCalled();
			expect(child._parentDom).to.equal(null);
			expect(scratch.innerHTML).to.equal('');
		});

		it('should be called when child fails in componentDidMount', () => {
			ThrowErr.prototype.componentDidMount = throwExpectedError;

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when child fails in getDerivedStateFromProps', () => {
			ThrowErr.getDerivedStateFromProps = throwExpectedError;

			vi.spyOn(ThrowErr.prototype, 'render');
			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);

			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
			expect(ThrowErr.prototype.render).not.toHaveBeenCalled();
		});

		it('should be called when child fails in getSnapshotBeforeUpdate', () => {
			ThrowErr.prototype.getSnapshotBeforeUpdate = throwExpectedError;

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			thrower.forceUpdate();
			rerender();

			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when child fails in componentDidUpdate', () => {
			ThrowErr.prototype.componentDidUpdate = throwExpectedError;

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);

			thrower.forceUpdate();
			rerender();
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when child fails in componentWillUpdate', () => {
			ThrowErr.prototype.componentWillUpdate = throwExpectedError;

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);

			thrower.forceUpdate();
			rerender();
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when child fails in componentWillReceiveProps', () => {
			ThrowErr.prototype.componentWillReceiveProps = throwExpectedError;

			let receiver;
			class Receiver extends Component {
				constructor() {
					super();
					this.state = { foo: 'bar' };
					receiver = this;
				}
				componentDidCatch(error) {
					this.setState({ error });
				}
				render() {
					return this.state.error ? (
						String(this.state.error)
					) : (
						<ThrowErr foo={this.state.foo} />
					);
				}
			}

			vi.spyOn(Receiver.prototype, 'componentDidCatch');
			render(<Receiver />, scratch);

			receiver.setState({ foo: 'baz' });
			rerender();

			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when child fails in shouldComponentUpdate', () => {
			ThrowErr.prototype.shouldComponentUpdate = throwExpectedError;

			let receiver;
			class Receiver extends Component {
				constructor() {
					super();
					this.state = { foo: 'bar' };
					receiver = this;
				}
				componentDidCatch(error) {
					this.setState({ error });
				}
				render() {
					return this.state.error ? (
						String(this.state.error)
					) : (
						<ThrowErr foo={this.state.foo} />
					);
				}
			}

			vi.spyOn(Receiver.prototype, 'componentDidCatch');
			render(<Receiver />, scratch);

			receiver.setState({ foo: 'baz' });
			rerender();

			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when child fails in componentWillUnmount', () => {
			ThrowErr.prototype.componentWillUnmount = throwExpectedError;

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			render(
				<Receiver>
					<div />
				</Receiver>,
				scratch
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when applying a Component ref', () => {
			const Foo = props => <div ref={props.ref} />;

			const ref = value => {
				if (value) {
					throwExpectedError();
				}
			};

			// In React, an error boundary handles it's own refs:
			// https://codesandbox.io/s/react-throwing-refs-lk958
			class Receiver extends Component {
				componentDidCatch(error) {
					this.setState({ error });
				}
				render() {
					return this.state.error ? (
						String(this.state.error)
					) : (
						<Foo ref={ref} />
					);
				}
			}

			vi.spyOn(Receiver.prototype, 'componentDidCatch');
			render(<Receiver />, scratch);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when applying a DOM ref', () => {
			const ref = value => {
				if (value) {
					throwExpectedError();
				}
			};

			// In React, an error boundary handles it's own refs:
			// https://codesandbox.io/s/react-throwing-refs-lk958
			class Receiver extends Component {
				componentDidCatch(error) {
					this.setState({ error });
				}
				render() {
					return this.state.error ? (
						String(this.state.error)
					) : (
						<div ref={ref} />
					);
				}
			}

			vi.spyOn(Receiver.prototype, 'componentDidCatch');
			render(<Receiver />, scratch);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when unmounting a ref', () => {
			const ref = value => {
				if (value == null) {
					throwExpectedError();
				}
			};

			ThrowErr.prototype.render = () => <div ref={ref} />;

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			render(
				<Receiver>
					<div />
				</Receiver>,
				scratch
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledOnce();
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should be called when functional child fails', () => {
			function ThrowErr() {
				throwExpectedError();
			}

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		[null, undefined].forEach(value => {
			describe(`when a child throws ${value}`, () => {
				let caught;

				class Boundary extends Component {
					componentDidCatch(error) {
						caught.push(error);
						this.setState({ failed: true });
					}

					render() {
						return this.state.failed ? 'caught' : this.props.children;
					}
				}

				function Thrower() {
					throw value;
				}

				beforeEach(() => {
					caught = [];
				});

				it('should be called on render', () => {
					render(
						<Boundary>
							<Thrower />
						</Boundary>,
						scratch
					);
					rerender();
					expect(caught).to.deep.equal([value]);
					expect(scratch.innerHTML).to.equal('caught');
				});

				it('should be called on hydrate', () => {
					scratch.innerHTML = '<div>server</div>';
					hydrate(
						<Boundary>
							<Thrower />
						</Boundary>,
						scratch
					);
					rerender();
					expect(caught).to.deep.equal([value]);
					expect(scratch.innerHTML).to.equal('caught');
				});
			});
		});

		it('should be called when child inside a Fragment fails', () => {
			function ThrowErr() {
				throwExpectedError();
			}

			render(
				<Receiver>
					<Fragment>
						<ThrowErr />
					</Fragment>
				</Receiver>,
				scratch
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should re-render with new content', () => {
			class ThrowErr extends Component {
				componentWillMount() {
					throw new Error('Error contents');
				}
				render() {
					return 'No error!?!?';
				}
			}

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			rerender();
			expect(scratch).to.have.property('textContent', 'Error: Error contents');
		});

		it('should be able to adapt and rethrow errors', () => {
			let adaptedError;
			class Adapter extends Component {
				componentDidCatch(error) {
					throw (adaptedError = new Error(
						'Adapted ' +
							String(error && 'message' in error ? error.message : error)
					));
				}
				render() {
					return <div>{this.props.children}</div>;
				}
			}

			function ThrowErr() {
				throwExpectedError();
			}

			vi.spyOn(Adapter.prototype, 'componentDidCatch');
			render(
				<Receiver>
					<Adapter>
						<ThrowErr />
					</Adapter>
				</Receiver>,
				scratch
			);

			expect(Adapter.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				adaptedError,
				expect.anything()
			);

			rerender();
			expect(scratch).to.have.property('textContent', 'Error: Adapted Error!');
		});

		describe('when getDerivedStateFromError succeeds and componentDidCatch rethrows', () => {
			let adaptedError;
			class Adapter extends Component {
				static getDerivedStateFromError() {
					return { failed: true };
				}
				componentDidCatch(error) {
					throw (adaptedError = new Error('Adapted ' + error.message));
				}
				render() {
					return this.state.failed ? 'Adapter fallback' : this.props.children;
				}
			}

			// No error handling: must never be treated as the boundary
			function Plain(props) {
				return <div>{props.children}</div>;
			}

			function ThrowErr() {
				throwExpectedError();
			}

			it('should bubble the new error past ancestors without error handling', () => {
				render(
					<Receiver>
						<Plain>
							<Adapter>
								<ThrowErr />
							</Adapter>
						</Plain>
					</Receiver>,
					scratch
				);

				expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
					adaptedError,
					expect.anything()
				);

				rerender();
				expect(scratch).to.have.property(
					'textContent',
					'Error: Adapted Error!'
				);
			});

			it('should throw the new error when no ancestor handles it', () => {
				expect(() =>
					render(
						<Plain>
							<Adapter>
								<ThrowErr />
							</Adapter>
						</Plain>,
						scratch
					)
				).to.throw('Adapted Error!');
			});
		});

		it('should not treat a dirty ancestor without error handling as a boundary', () => {
			let parent;
			class Parent extends Component {
				render() {
					parent = this;
					return <div>{this.props.children}</div>;
				}
			}
			class Sibling extends Component {
				componentDidMount() {
					// Leaves Parent dirty (a pending update) when ThrowErr's
					// componentDidMount throws right after this one.
					parent.setState({ x: 1 });
				}
				render() {
					return <i>a</i>;
				}
			}
			class ThrowErr extends Component {
				componentDidMount() {
					throwExpectedError();
				}
				render() {
					return <i>b</i>;
				}
			}

			expect(() =>
				render(
					<Parent>
						<Sibling />
						<ThrowErr />
					</Parent>,
					scratch
				)
			).to.throw(expectedError);
		});

		it('should bubble on repeated errors', () => {
			class Adapter extends Component {
				componentDidCatch(error) {
					// Try to handle the error
					this.setState({ error });
				}
				render() {
					// But fail at doing so
					if (this.state.error) {
						throw this.state.error;
					}
					return <div>{this.props.children}</div>;
				}
			}

			function ThrowErr() {
				throwExpectedError();
			}

			vi.spyOn(Adapter.prototype, 'componentDidCatch');

			render(
				<Receiver>
					<Adapter>
						<ThrowErr />
					</Adapter>
				</Receiver>,
				scratch
			);
			rerender();

			expect(Adapter.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
			expect(scratch).to.have.property('textContent', 'Error: Error!');
		});

		it('should skip the boundary when the retry render throws again', () => {
			let catches = 0;
			class Boundary extends Component {
				componentDidCatch() {
					catches++;
					this.setState({ attempt: catches });
				}
				render() {
					return (
						<div>
							<Thrower />
						</div>
					);
				}
			}
			function Thrower() {
				throwExpectedError();
			}

			render(
				<Receiver>
					<Boundary />
				</Receiver>,
				scratch
			);
			expect(catches).to.equal(1);

			// The retry render throws again: Boundary is now processing that
			// error and must be skipped so it bubbles up to Receiver instead of
			// being re-caught (which would schedule retries forever).
			rerender();
			expect(catches).to.equal(1);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
			expect(scratch).to.have.property('textContent', 'Error: Error!');
		});

		it('should bubble on ignored errors', () => {
			class Adapter extends Component {
				componentDidCatch() {
					// Ignore the error
				}
				render() {
					return <div>{this.props.children}</div>;
				}
			}

			function ThrowErr() {
				throw new Error('Error!');
			}

			vi.spyOn(Adapter.prototype, 'componentDidCatch');

			render(
				<Receiver>
					<Adapter>
						<ThrowErr />
					</Adapter>
				</Receiver>,
				scratch
			);
			rerender();

			expect(Adapter.prototype.componentDidCatch).toHaveBeenCalled();
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalled();
			expect(scratch).to.have.property('textContent', 'Error: Error!');
		});

		it('should not bubble on caught errors', () => {
			class TopReceiver extends Component {
				componentDidCatch(error) {
					this.setState({ error });
				}
				render() {
					return (
						<div>
							{this.state.error
								? String(this.state.error)
								: this.props.children}
						</div>
					);
				}
			}

			function ThrowErr() {
				throwExpectedError();
			}

			vi.spyOn(TopReceiver.prototype, 'componentDidCatch');

			render(
				<TopReceiver>
					<Receiver>
						<ThrowErr />
					</Receiver>
				</TopReceiver>,
				scratch
			);
			rerender();

			expect(TopReceiver.prototype.componentDidCatch).not.toHaveBeenCalled();
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
			expect(scratch).to.have.property('textContent', 'Error: Error!');
		});

		it('should be called through non-component parent elements', () => {
			ThrowErr.prototype.render = throwExpectedError;
			render(
				<Receiver>
					<div>
						<ThrowErr />
					</div>
				</Receiver>,
				scratch
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it('should bubble up when ref throws on component that is not an error boundary', () => {
			const ref = value => {
				if (value) {
					throwExpectedError();
				}
			};

			function ThrowErr() {
				return <div ref={ref} />;
			}

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			expect(Receiver.prototype.componentDidCatch).toHaveBeenCalledWith(
				expectedError,
				expect.anything()
			);
		});

		it.skip('should successfully unmount constantly throwing ref', () => {
			const buggyRef = throwExpectedError;

			function ThrowErr() {
				return <div ref={buggyRef}>ThrowErr</div>;
			}

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);
			rerender();

			expect(scratch.innerHTML).to.equal('<div>Error: Error!</div>');
		});

		it('should pass errorInfo on render error', () => {
			let info;
			class Receiver extends Component {
				constructor(props) {
					super(props);
					this.state = { error: null };
				}
				componentDidCatch(error, errorInfo) {
					info = errorInfo;
					this.setState({ error });
				}
				render() {
					if (this.state.error) return <div />;
					return this.props.children;
				}
			}

			function ThrowErr() {
				throw new Error('fail');
			}

			render(
				<Receiver>
					<ThrowErr />
				</Receiver>,
				scratch
			);

			expect(info).to.deep.equal({});
		});

		// New test mirroring React example but using shouldComponentUpdate instead of memo
		it('should recover and render siblings when child throws once and uses shouldComponentUpdate', () => {
			let causeError = true;

			const Render = ({ n }) => <p>test {n}</p>;

			class TestWithSCU extends Component {
				shouldComponentUpdate(nextProps) {
					return nextProps.n !== this.props.n;
				}
				render(props) {
					const { n } = props;
					if (n === 2 && causeError) {
						throw new Error('test error');
					}
					return <Render n={n} />;
				}
			}

			class App extends Component {
				componentDidCatch() {
					causeError = false;
					this.setState({});
				}
				render() {
					return (
						<div>
							<h1>Example</h1>
							<TestWithSCU n={1} />
							<TestWithSCU n={2} />
							<TestWithSCU n={3} />
						</div>
					);
				}
			}

			vi.spyOn(App.prototype, 'componentDidCatch');
			render(<App />, scratch);
			rerender();

			expect(App.prototype.componentDidCatch).toHaveBeenCalledOnce();
			expect(scratch.textContent).to.equal('Exampletest 1test 2test 3');
		});

		it('should keep a keyed child that moves and throws in place', () => {
			let shouldThrow = false;

			function Thrower() {
				if (shouldThrow) throw new Error('test error');
				return 'A';
			}
			const D = () => 'D';
			const E = () => null;

			class Boundary extends Component {
				componentDidCatch() {
					shouldThrow = false;
					this.setState({});
				}
				render() {
					return this.props.children;
				}
			}

			render(
				<Boundary>
					<div>
						<E key="e" />
						<Thrower key="a" />
					</div>
				</Boundary>,
				scratch
			);
			expect(scratch.textContent).to.equal('A');

			shouldThrow = true;
			render(
				<Boundary>
					<div>
						<Thrower key="a" />
						<D key="d" />
						<E key="e" />
					</div>
				</Boundary>,
				scratch
			);
			expect(scratch.textContent).to.equal('AD');

			rerender();
			expect(scratch.textContent).to.equal('AD');
		});

		it('should not reuse a component that unmounted itself before throwing', () => {
			let parent;
			let swap = false;
			let swapped = false;
			let id = 0;
			const log = [];

			class Child extends Component {
				constructor(props) {
					super(props);
					this.id = ++id;
				}
				componentWillReceiveProps() {
					if (swap) {
						// Unmounts this component while it is being diffed
						swapped = true;
						parent.setState({});
						rerender();
					}
				}
				componentDidMount() {
					log.push('mount ' + this.id);
				}
				componentWillUnmount() {
					log.push('unmount ' + this.id);
				}
				render() {
					return <p>{this.id}</p>;
				}
			}
			function Thrower() {
				throw new Error('replacement failed');
			}
			class Parent extends Component {
				render() {
					parent = this;
					return swapped ? <Thrower /> : <Child />;
				}
			}

			render(<Parent />, scratch);
			expect(log).to.deep.equal(['mount 1']);

			swap = true;
			expect(() => render(<Parent />, scratch)).to.throw('replacement failed');
			expect(log).to.deep.equal(['mount 1', 'unmount 1']);

			swap = swapped = false;
			render(<Parent />, scratch);
			expect(log).to.deep.equal(['mount 1', 'unmount 1', 'mount 2']);

			render(null, scratch);
			expect(log).to.deep.equal([
				'mount 1',
				'unmount 1',
				'mount 2',
				'unmount 2'
			]);
		});
	});
});
