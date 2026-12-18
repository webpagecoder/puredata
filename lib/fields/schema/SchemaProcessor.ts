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
import { Schema, SchemaChain } from './SchemaChain.ts';
import { Field } from '../Field.ts';
import { Node } from '../../node/Node.ts';
import { NodeMixin } from '../../node/NodeMixin.ts';
import { IS_NODE, NodeInterface } from '../../node/NodeInterface.ts';
import { PointerField } from './pointer/PointerField.ts';
import { ConditionalField } from './conditional/ConditionalField.ts';

/** Schema entries mapped to their compiled processors. */
export type CompiledSchema<P = Processor> = Record<string, P>;

/** Constructor options for a schema processor. */
export type SchemaProcessorCtorParams = AnyProcessorCtorParams<SchemaChain> & {
    path?: Path;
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

export type PointerFieldCollection = Array<{ destinationNode: NodeInterface<Field>; key: string }>;

class BoundObjectProcessor extends ObjectProcessor<SchemaChain> { }

/** Compiles and runs processors for a nested schema, references, and conditions. */
class SchemaProcessor extends NodeMixin<Processor, typeof BoundObjectProcessor>(BoundObjectProcessor) {

    private _deferredEntities: Processor[];


    private _referenceGraph: DependencyGraph | null;


    /** Creates a schema processor and builds its child processor tree. */
    constructor(args: SchemaProcessorCtorParams) {
        super(args);

        let {
            field,
            fieldGraph = null,
            isLocalRoot = true,
            isGlobalRoot = true,


        } = args;


        this._deferredEntities = [];

        this._referenceGraph = new DependencyGraph();

        const fieldTree = this._buildResolvedFieldTree();

        const refGraph = this._buildReferenceGraph(fieldTree);
        console.log(fieldTree, refGraph);

    }

    private _assertPathExists(node: NodeInterface<Field>, referencePath: Path): void {
        const resolvedNode = node.resolvePath(referencePath);
        if (!resolvedNode) {
            throw new Error(`At key ${node.path.toNormalizedString()}: Cannot resolve path: ${referencePath}`);
        }
    }

    private _buildReferenceGraph(fieldTree: NodeInterface<Field>, referenceGraph = this._createDependencyGraph(fieldTree)): DependencyGraph {
        const field = fieldTree.innerData;

        if (field) {
            const allReferences = this._getReferencesInsideField(field);
            for (const reference of allReferences) {
                const fieldTreePath = fieldTree.path;
                this._assertPathExists(fieldTree, reference.config.path);
                referenceGraph.addDependency(
                    referenceGraph.getOrCreateNode(fieldTreePath.toNormalizedString()),
                    referenceGraph.getOrCreateNode(fieldTreePath.move(reference.config.path).toNormalizedString())
                );
            }
        }

        for (const key of Object.keys(fieldTree.children)) {
            this._buildReferenceGraph(fieldTree.children[key], referenceGraph);
        }

        return referenceGraph;
    }

    private _getReferencesInsideField(field: Field): Set<ReferenceField> {
        if (field instanceof ReferenceField) {
            return new Set([field]);
        }

        const referenceSet = new Set<ReferenceField>();

        const { defaultValue } = field.config;
        if (defaultValue instanceof ReferenceField) {
            // If the default value is a reference, we need to include it in the references set
            referenceSet.add(defaultValue);
        }

        if (field instanceof AnyChain) {
            // We have a chained processor, so we need to check its pipeline for references
            for (const { argsOrCallback } of field.pipeline) {
                const argsArray = typeof argsOrCallback === 'function' ? argsOrCallback.call(field) : argsOrCallback;
                if (argsArray) {
                    for (const arg of argsArray) {
                        if (arg instanceof ReferenceField) {
                            referenceSet.add(arg);
                        }
                    }
                }
            }
        }

        return referenceSet;
    }

    private _buildResolvedFieldTree() {

        // Create processor tree and grab any pointer fields for later processing

        const schemaFields = new Node<Field>({ innerData: this.field });
        const pointerFields: PointerFieldCollection = [];

        this._collectSchemaFieldsAndPointers({
            destinationNode: schemaFields,
            sourceSchema: this.field.config.schema,
            pointerFields
        });

        if (pointerFields.length === 0) {
            // If no pointer fields, return right away, no need to build dependency graph
            return schemaFields;
        }

        const fieldGraph = this._createDependencyGraph(schemaFields);

        for (const { destinationNode, key } of pointerFields) {

            const childPath = destinationNode.path.appendSegment(key);
            const pointerFieldPath = (destinationNode.children[key].innerData as PointerField).config.fieldPath;

            let pointerNode = destinationNode.resolvePath(pointerFieldPath);
            const originalPointer = pointerNode;
            while (pointerNode && pointerNode.innerData instanceof PointerField) {
                const nextPointerNode = pointerNode.resolvePath(pointerNode.innerData.config.fieldPath);
                if (!nextPointerNode) {
                    pointerNode = null;
                    break;
                }
                else if (originalPointer === nextPointerNode) {
                    throw new Error('Field pointer is circular at key: ' + childPath.toNormalizedString());
                }
                pointerNode = nextPointerNode;
            }

            if (!pointerNode) {
                throw new Error(
                    'At key ' + childPath.toNormalizedString() + ': unable to resolve referenced field path ' +
                    pointerFieldPath.toNormalizedString()
                );
            }

            fieldGraph.addDependency(
                fieldGraph.getOrCreateNode(childPath.toNormalizedString()),
                fieldGraph.getOrCreateNode(childPath.move(pointerFieldPath).toNormalizedString())
            );

            if (fieldGraph.isCircular()) {
                throw new Error('Field pointer is circular at key: ' + childPath.toNormalizedString());
            }

            const pointerField = pointerNode.innerData || pointerNode;
            if (!pointerField || !(pointerField instanceof Field) || pointerField instanceof ConditionalField) {
                throw new Error(
                    'At key ' + childPath.toNormalizedString() + ': unable to resolve referenced field path ' +
                    pointerFieldPath.toNormalizedString()
                );
            }

            const destinationNodeChild = destinationNode.setChild(key, pointerField);
            if (pointerField instanceof SchemaChain) {
                this._collectSchemaFieldsAndPointers({
                    destinationNode: destinationNodeChild,
                    sourceSchema: pointerField.config.schema,
                    pointerFields
                });
            }

        }

        return schemaFields;
    }


    private _collectSchemaFieldsAndPointers(
        args: {
            destinationNode: NodeInterface<Field>,
            sourceSchema: Schema,
            pointerFields: PointerFieldCollection
        }
    ): void {

        const { destinationNode, sourceSchema, pointerFields = [] } = args;

        for (const key of Object.keys(sourceSchema)) {
            const childValue = sourceSchema[key];

            if (Utils.isPlainObject(childValue)) {
                this._collectSchemaFieldsAndPointers({
                    destinationNode: destinationNode.setChild(key, new Node<Field>()),
                    sourceSchema: childValue,
                    pointerFields
                });
            }
            else if (childValue instanceof SchemaChain) {
                this._collectSchemaFieldsAndPointers({
                    destinationNode: destinationNode.setChild(key, childValue),
                    sourceSchema: childValue.config.schema,
                    pointerFields
                });
            }
            else {
                // todo: childValue possibly a non field - fix this
                destinationNode.setChild(key, childValue);
                if (childValue instanceof PointerField) {
                    pointerFields.push({
                        destinationNode,
                        key
                    });
                }

            }
        }
    }




    private _createDependencyGraph(parentNode: NodeInterface, graph: DependencyGraph = new DependencyGraph()) {

        const { children } = parentNode;
        const parentGraphNode = graph.getOrCreateNode(parentNode.path.toNormalizedString());

        for (const key of Object.keys(children)) {
            const childNode = children[key];
            graph.addDependency(
                parentGraphNode,
                graph.getOrCreateNode(childNode.path.toNormalizedString())
            );
            if (!childNode.isLeaf) {
                this._createDependencyGraph(childNode, graph);
            }
        }
        return graph;
    }



    /*
    create reg processors
    create graph dependency for fields and for their refs (if any)
    save all pointer fields and their container/key to go through later, save as:
    parent container, key
    set boolean if any reference vars exist
    
    after, calculate fileld pointers if any and put in their spots
    
    if there are refs, build reference dependeny graph
    
    then

    construct processors that are not pointerfields
    build the pointerfield dependency tree at same time
    save parent/key of all pointer fields encountered to process after this function
    */
    private _constructSchemaProcessors(
        args: {
            destinationNode: NodeInterface<Processor>,
            sourceNode: NodeInterface<Field>,
            pointerFields: Array<{ destinationNode: NodeInterface<Processor>; sourceNode: NodeInterface<Field>; key: string; pointerPath: Path }>
        }
    ): void {

        const { destinationNode, sourceNode, pointerFields = [] } = args;
        const { children } = sourceNode;

        for (const key of Object.keys(children)) {
            const childNode = children[key];
            let childField;

            if (childNode instanceof SchemaChain) {
                childField = childNode;
            }
            else if (childNode.innerData instanceof Field) {
                childField = childNode.innerData;
            }

            if (childField) {
                // We have a field that needs processing

                // Check for any pointer fields and save them for later processing
                if (childField instanceof PointerField) {
                    pointerFields.push({
                        destinationNode,
                        sourceNode,
                        key
                    });
                }
                else {
                    destinationNode.setChild(key, childField.createProcessor({
                        field: childField,
                        pointerFields
                    }));
                }

            }
            else {
                // If its not a field, it must be a sub-schema, so we need to create a new processor for it and recurse
                const subSchema = new Node<Processor>();
                destinationNode.setChild(key, subSchema);
                this._constructSchemaProcessors({
                    destinationNode: subSchema,
                    sourceNode: childNode,
                    pointerFields
                });

            }

        }
    }







    //  private _constructSchemaProcessors(
    //         args: {
    //             destinationNode: NodeInterface<Processor>,
    //             sourceNode: NodeInterface<Field>,
    //             path: Path,
    //             fieldGraph: DependencyGraph,
    //             pointerFields: Array<{ parentNode: NodeInterface<Processor>; childKey: string }>
    //         }
    //     ): void {

    //         const { destinationNode, sourceNode, path, fieldGraph, pointerFields } = args;

    //         const { children } = sourceNode;

    //         // Construct parent node for default dependency graph
    //         const parentDependencyNode = fieldGraph.getOrCreateNode(path.toNormalizedString());

    //         for (const key of Object.keys(children)) {

    //             const childPath = path.appendSegment(key);
    //             const childDependencyNode = fieldGraph.getOrCreateNode(childPath.toNormalizedString());
    //             fieldGraph.addDependency(parentDependencyNode, childDependencyNode);


    //             const childNode = children[key];
    //             let childField;
    //             if (childNode instanceof SchemaChain) {
    //                 childField = childNode;
    //             }
    //             else if (childNode.innerData instanceof Field) {
    //                 childField = childNode.innerData;
    //             }

    //             if (childField) {
    //                 // We have a field that needs processing

    //                 // Check for any pointer fields and save them for later processing
    //                 if (childField instanceof PointerField) {
    //                     const pointerPath = childPath.parent().move(childField.config.fieldPath);
    //                     fieldGraph.addDependency(
    //                         childDependencyNode,
    //                         fieldGraph.getOrCreateNode(pointerPath.toNormalizedString())
    //                     );

    //                     if (fieldGraph.isCircular()) {
    //                         throw new Error('Field pointer is circular at path: ' + childPath.toNormalizedString());
    //                     }
    //                     pointerFields.push({
    //                         destinationNode,
    //                         sourceNode,
    //                         key,
    //                         pointerPath
    //                     });
    //                 }
    //                 else {
    //                     const childProcessor = childField.createProcessor({
    //                         field: childField,
    //                         path: childPath,
    //                         fieldGraph,
    //                         pointerFields
    //                     })
    //                     destinationNode.setChild(key, childProcessor);
    //                 }



    //             }
    //             else {
    //                 // If its not a field, it must be a sub-schema, so we need to create a new processor for it and recurse
    //                 const subSchema = new Node<Processor>();
    //                 destinationNode.setChild(key, subSchema);
    //                 this._constructSchemaProcessors({
    //                     destinationNode: subSchema,
    //                     sourceNode: childNode,
    //                     path: path.appendSegment(key),
    //                     fieldGraph,
    //                     pointerFields
    //                 });

    //             }

    //         }
    //     }






    //_fieldContainsReferences



    // /**
    //  * Compiles child processors and registers deferred conditions and references.
    //  *
    //  * @param context Absolute-path and reference-resolution context.
    //  * @returns This compiled processor.
    //  */
    // public override compile(context: SchemaCompilationContext = {}): this {

    //     super.compile();

    //     const deferredEntities: DeferredEntities = {
    //         processors: [],
    //         conditionals: [],
    //         nests: []
    //     };

    //     // Sort and compile all diff types of processors in tree
    //     this._compileChildProcessors(this, context, deferredEntities);

    //     //Register all the deferred processors in order
    //     this._deferredEntities = [
    //         ...deferredEntities.processors,
    //         ...deferredEntities.conditionals,
    //         ...deferredEntities.nests,
    //     ]

    //     return this;
    // }

    private _compileChildProcessors(
        processorTree: Node<Processor>,
        context: SchemaCompilationContext,
        path: Path,
        deferredEntities: DeferredEntities
    ): void {
        return;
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
                    const referenceSet = this._getReferencesInsideField(processor);

                    if (referenceSet.size > 0) {
                        processors.push(finalProcessor);
                        finalProcessor.defer();

                        const { _fieldGraph: _dependencyGraph } = this;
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
    private _getReferencesWithinField(field: Field): Set<ReferenceField> {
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

        if (field instanceof AnyChain) {
            // We have a chained field, so we need to check its pipeline for references
            for (const { argsOrCallback } of field.pipeline) {
                const argsArray = typeof argsOrCallback === 'function'
                    ? argsOrCallback.call(field)
                    : (argsOrCallback || []);

                for (const arg of argsArray) {
                    if (arg instanceof ReferenceField) {
                        // If the argument is a reference, we need to include it in the references set
                        referenceSet.add(arg);
                    }
                }
            }
        }

        // Check field config for any other properties that might be ReferenceFields
        for (const key of Object.keys(field.config)) {
            const value = field.config[key];
            if (value instanceof ReferenceField) {
                referenceSet.add(value);
            }
        }

        return referenceSet;
    }



    // private _getReferencesWithinProcessor(processor: Processor): Set<ReferenceField> {
    //     const { field } = processor;

    //     if (field instanceof ReferenceField) {
    //         // If the field itself is a reference, we don't need to check its pipeline, just return it
    //         return new Set([field]);
    //     }

    //     const referenceSet = new Set<ReferenceField>();

    //     const { defaultValue } = field.config;
    //     if (defaultValue instanceof ReferenceField) {
    //         // If the default value is a reference, we need to include it in the references set
    //         referenceSet.add(defaultValue);
    //     }

    //     if (processor instanceof AnyProcessor) {
    //         // We have a chained processor, so we need to check its pipeline for references
    //         for (const { argsOrCallback } of (field as AnyChain).pipeline) {
    //             if (argsOrCallback) {
    //                 for (const arg of (processor as AnyProcessor).resolveStepArgs(argsOrCallback)) {
    //                     if (arg instanceof ReferenceField) {
    //                         // If the argument is a reference, we need to include it in the references set
    //                         referenceSet.add(arg);
    //                     }
    //                 }
    //             }
    //         }
    //     }
    //     return referenceSet;
    // }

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
        const result = this._fieldGraph.execute({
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
