'use strict';

import { Path } from '../../Path.ts';
import { DependencyGraph, DependencyGraphContext } from '../../graph/DependencyGraph.ts';
import { ValueTracker } from '../../tracker/ValueTracker.ts';
import { Utils } from '../../Utils.ts';
import { AnyChain } from '../any/AnyChain.ts';
import { AnyProcessor, AnyProcessorCtorParams } from '../any/AnyProcessor.ts';
import { ObjectProcessor } from '../object/ObjectProcessor.ts';
import { Processor, ProcessorCompilationContext, ProcessorCtorParams, State } from '../Processor.ts';
import { ConditionalProcessor } from './conditional/ConditionalProcessor.ts';
import { PointerProcessor } from './pointer/PointerProcessor.ts';
import { ReferenceField } from './reference/ReferenceField.ts';
import { SchemaChain } from './SchemaChain.ts';
import { Field } from '../Field.ts';
import { Node } from '../../node/Node.ts';
import { NodeMixin } from '../../node/NodeMixin.ts';
import { IS_NODE, NodeInterface } from '../../node/NodeInterface.ts';
import { PointerField } from './pointer/PointerField.ts';

/** Schema entries mapped to their compiled processors. */
export type CompiledSchema<P = Processor> = Record<string, P>;

/** Constructor options for a schema processor. */
export type SchemaProcessorCtorParams = AnyProcessorCtorParams<SchemaChain> & {
    absolutePath?: Path;
    parent?: Node<Processor> | null;
    processorPointerGraph?: DependencyGraph;
    dependencyGraph: DependencyGraph;
}

/** Context used while compiling schema processors. */
export type SchemaCompilationContext = ProcessorCompilationContext;

/** Deferred processing entry for a child processor. */
export type DeferredProcessorContext = [
    childKey: string,
    processor: Processor,
    parentTracker: ValueTracker,
];

/** Data shared by callbacks that resolve schema references. */
export type ReferenceResolverContext = DependencyGraphContext & {
    deferredEntities: DeferredProcessorContext[];
    rootTracker: ValueTracker;
    failFast: boolean;
};

export type DeferredEntities = {
    processors: Processor[],
    conditionals: ConditionalProcessor[],
    nests: PointerProcessor[]
}

class BoundObjectProcessor extends ObjectProcessor<SchemaChain> { }

/** Compiles and runs processors for a nested schema, references, and conditions. */
class SchemaProcessor extends NodeMixin<Processor, typeof BoundObjectProcessor>(BoundObjectProcessor) {

    private _deferredEntities: Processor[];
    private _dependencyGraph: DependencyGraph;


    /** Creates a schema processor and builds its child processor tree. */
    constructor(args: SchemaProcessorCtorParams) {
        super(args);

        const {
            field,
            dependencyGraph = new DependencyGraph()
        } = args;


        // const processorTree = new Node<Processor>();
        // processorTree.parent = parent;
        // processorTree.path = absolutePath;

        this._deferredEntities = [];
        this._dependencyGraph = dependencyGraph;

        // Create processor tree and any sub-schemas
        this._constructSchemaProcessors(this, field);

        this._populateDependencyGraph();

        console.log();
    }

    private _constructSchemaProcessors(
        parentProcessor: NodeInterface<Processor>,
        parentField: NodeInterface<Field>,
    ): void {


        const { children } = parentField;

        for (const key of Object.keys(children)) {
            const node = children[key];




            let childField;
            if (node instanceof SchemaChain) {
                childField = node;
            }
            else if (node.innerData instanceof Field) {
                childField = node.innerData;
            }

            let childNode;
            if (childField) {
                const childProcessor = childField.createProcessor({
                    field: childField,
                })
                childNode = parentProcessor.setChild(key, childProcessor);

            }
            else {
                const subSchema = new Node<Processor>();
                childNode = parentProcessor.setChild(key, subSchema);
                this._constructSchemaProcessors(subSchema, node);

            }

        }
    }

    private _populateDependencyGraph(processorTree: Node<Processor> = this): void {
        const { children } = processorTree;
        const { _dependencyGraph } = this;
        const parentNode = _dependencyGraph.getOrCreateNode(processorTree.path.toNormalizedString());

        for (const key of Object.keys(children)) {
            const child = children[key];
            _dependencyGraph.addDependency(
                parentNode,
                _dependencyGraph.getOrCreateNode(child.path.toNormalizedString())
            );
            if((child as any)[IS_NODE] === true) {
                this._populateDependencyGraph(child);
            }
        }
    }

    /**
     * Compiles child processors and registers deferred conditions and references.
     *
     * @param context Absolute-path and reference-resolution context.
     * @returns This compiled processor.
     */
    public override compile(context: SchemaCompilationContext = {}): this {

        super.compile();

        const deferredEntities: DeferredEntities = {
            processors: [],
            conditionals: [],
            nests: []
        };

        // Sort and compile all diff types of processors in tree
        this._compileChildProcessors(this, context, deferredEntities);

        //Register all the deferred processors in order
        this._deferredEntities = [
            ...deferredEntities.processors,
            ...deferredEntities.conditionals,
            ...deferredEntities.nests,
        ]

        return this;
    }

    private _compileChildProcessors(
        processorTree: Node<Processor>,
        context: SchemaCompilationContext,
        deferredEntities: DeferredEntities
    ): void {

        const {
            absolutePath = new Path('/')
        } = context;

        const {
            processors,
            conditionals,
            nests
        } = deferredEntities;

        for (const key of Object.keys(processorTree.children)) {
            const processor = processorTree.children[key];
            const childAbsolutePath = absolutePath.appendSegment(key);
            const newContext = Object.assign({}, context, {
                absolutePath: childAbsolutePath,
            });

            if (processor instanceof Node) {
                this._compileChildProcessors(processor, newContext, deferredEntities);
            }
            else {
                const finalProcessor = processor.compile(newContext);

                if (finalProcessor instanceof ConditionalProcessor) {
                    conditionals.push(finalProcessor);
                    finalProcessor.defer();
                }
                else if (finalProcessor instanceof PointerProcessor) {
                    nests.push(finalProcessor);
                    finalProcessor.defer();
                }
                else {
                    const referenceSet = this._getReferencesWithinProcessor(processor);

                    if (referenceSet.size > 0) {
                        processors.push(finalProcessor);
                        finalProcessor.defer();

                        const { _dependencyGraph } = this;
                        const consumerNode = _dependencyGraph.getOrCreateNode(childAbsolutePath.toNormalizedString());

                        consumerNode.callback = ((context): boolean => {
                            const {
                                failFast,
                                rootTracker
                            } = context as ReferenceResolverContext;

                            const consumerTracker = rootTracker.resolvePath(childAbsolutePath.toNormalizedString()) as ValueTracker | null;

                            if (!consumerTracker) {
                                rootTracker.addError('schema/referenceNotFound', { //todo: add these error message checks throughout schema processor for missing refs
                                    path: childAbsolutePath.toRelative()
                                });
                                return false;
                            }

                            finalProcessor.process(consumerTracker);

                            // Fail fast if needed
                            if (consumerTracker.fail && failFast) {
                                return false;
                            }
                            return true;

                        });

                        for (const reference of referenceSet) {
                            _dependencyGraph.addDependency(
                                consumerNode,
                                _dependencyGraph.getOrCreateNode(
                                    childAbsolutePath.parent().move(reference.config.path).toString()
                                )
                            );
                        }
                    }
                }
            }
        }
    }

    /** Finds reference fields used by a processor and its pipeline. */
    private _getReferencesWithinProcessor(processor: Processor): Set<ReferenceField> {
        const { field } = processor;

        if (field instanceof ReferenceField) {
            // If the field itself is a reference, we don't need to check its pipeline, just return it
            return new Set([field]);
        }

        const referenceSet = new Set<ReferenceField>();

        const { defaultValue } = field.config;
        if (defaultValue instanceof ReferenceField) {
            // If the default value is a reference, we need to include it in the references set
            referenceSet.add(defaultValue);
        }

        if (processor instanceof AnyProcessor) {
            // We have a chained processor, so we need to check its pipeline for references
            for (const { argsOrCallback } of (field as AnyChain).pipeline) {
                if (argsOrCallback) {
                    for (const arg of (processor as AnyProcessor).resolveStepArgs(argsOrCallback)) {
                        if (arg instanceof ReferenceField) {
                            // If the argument is a reference, we need to include it in the references set
                            referenceSet.add(arg);
                        }
                    }
                }
            }
        }
        return referenceSet;
    }

    private _stripExtraKeys(processorTree: Node<Processor>, value: unknown): unknown {
        if (!Utils.isPlainObject(value)) {
            return value;
        }

        let strippedObject = this.field.chainHandler.stripKeys(
            value as object,
            Object.keys(processorTree.children)
        ).value as Record<string, unknown>;

        const { children } = processorTree;
        for (const key of Object.keys(children)) {
            const processor = children[key];
            if (processor instanceof Node) {
                strippedObject[key] = this._stripExtraKeys(processor, (value as Record<string, unknown>)[key]);
            }
        }

        return strippedObject;
    }

    public override preProcess(tracker: ValueTracker): void {

        super.preProcess(tracker);
        if (this.field.config.stripExtraKeys) {
            const strippedValue = this._stripExtraKeys(this, tracker.value);
            tracker.setValue(strippedValue);
        }

    }

    private _processTree(
        processorTree: Node<Processor>,
        tracker: ValueTracker,
        deferredTrackers: Map<Processor, ValueTracker>
    ) {
        const {
            field: {
                config: {
                    failFast
                }
            },
        } = this;

        const { value } = tracker;

        const { children } = processorTree;
        for (const key of Object.keys(children)) {
            const processor = children[key] as Processor;
            const childTracker = tracker.createChild(
                processor.field,
                key,
                value !== undefined ? (value as Record<string, unknown>)[key] : undefined
            );

            if (processor instanceof Node) {
                this._processTree(processor, childTracker, deferredTrackers);
            }
            else if (!processor.deferred) {
                processor.process(childTracker);
                if (childTracker.fail && failFast) {
                    // Fail fast if needed
                    return;
                }
            }
            else {
                deferredTrackers.set(processor, childTracker);
            }
        }

    }

    /** Processes schema fields and then resolves deferred work at the root. */
    //todo is state needed anymore?
    public override process(tracker: ValueTracker, state: State = {}): void {

        // If immutable, handle that and exit
        const { defaultValue, mutable, failFast } = this.field.config;
        if (!mutable) {
            tracker.setValue(defaultValue);
            return;
        }

        // Preprocess 
        this.preProcess(tracker);
        if (tracker.fail) {
            return;
        }

        // Execute schema pipeline before diving inside
        this.executePipeline(tracker);
        if (tracker.fail) {
            return;
        }

        // Process the tree and capture any deferred processors and their trackers
        const deferredTrackers = new Map<Processor, ValueTracker>();
        this._processTree(this, tracker, deferredTrackers);

        // todo: use result here for failFast
        const result = this._dependencyGraph.execute({
            // deferredEntities,
            rootTracker: tracker,
            failFast
        });

        for (const [processor, tracker] of deferredTrackers) {
            processor.process(tracker);
            if (tracker.fail && failFast) {
                return;
            }
        }



        //     // Execute nest processors
        //     if (deferredNests.length > 0) {
        //         if (tracker.nestDepth == null) {
        //             // The tracker that contains nests is at level 0
        //             tracker.nestDepth = 0;
        //         }

        //         for (const [key, processor, nestTracker] of deferredNests) {
        //             const rawValue = nestTracker.rawValue;
        //             const value = Utils.isPlainObject(rawValue)
        //                 ? (rawValue as Record<PropertyKey, unknown>)[key]
        //                 : undefined;

        //             const childTracker = nestTracker.createChild(processor.field, key);
        //             childTracker.setValue(value);
        //             childTracker.nestDepth = tracker.nestDepth + 1;

        //             if (childTracker.nestDepth === 1) {
        //                 // The first nest level is the root of the nest, so we set the nest root to itself
        //                 childTracker.nestRoot = childTracker;
        //             }
        //             else {
        //                 childTracker.nestRoot = tracker.nestRoot;
        //             }

        //             processor.process(childTracker);
        //         }
        //     }




    }

}

export { SchemaProcessor };
