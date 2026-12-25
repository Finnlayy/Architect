import type { CandleBoostTreeNode } from '../shared/candlePatternTensorContracts';

/**
 * Pure TypeScript, zero-dependency ONNX Protobuf v8 binary serializer.
 * Encodes our XGBoost-style Gradient-Boosted Decision Trees into a valid
 * standard `ai.onnx.ml.TreeEnsembleClassifier` (opset 3) node with
 * `post_transform = "SOFTMAX"` so `softmax([0, z]) === [1 - sigmoid(z), sigmoid(z)]`.
 *
 * Output file is a genuine binary `.onnx` ModelProto readable by Python
 * `onnxruntime`, `onnx.checker`, and Netron.
 */

const textEncoder = new TextEncoder();

function encodeVarint(value: number): number[] {
  // Handle non-negative integers and 32-bit/safe-range signed ints via unsigned BigInt
  let v = BigInt(Math.trunc(value));
  if (v < 0n) {
    // 64-bit two's complement for negative int64 in protobuf
    v = (1n << 64n) + v;
  }
  const bytes: number[] = [];
  while (v >= 0x80n) {
    bytes.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  bytes.push(Number(v));
  return bytes;
}

function encodeTag(fieldNumber: number, wireType: number): number[] {
  return encodeVarint((fieldNumber << 3) | wireType);
}

function encodeVarintField(fieldNumber: number, value: number): number[] {
  return [...encodeTag(fieldNumber, 0), ...encodeVarint(value)];
}

function encodeFloat32Bytes(value: number): number[] {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setFloat32(0, Number.isFinite(value) ? value : 0, true); // little-endian
  return [view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)];
}

function encodeLengthDelimited(fieldNumber: number, payload: number[] | Uint8Array): number[] {
  const arr = payload instanceof Uint8Array ? Array.from(payload) : payload;
  return [...encodeTag(fieldNumber, 2), ...encodeVarint(arr.length), ...arr];
}

function encodeStringField(fieldNumber: number, text: string): number[] {
  return encodeLengthDelimited(fieldNumber, textEncoder.encode(text));
}

function encodePackedInt64Field(fieldNumber: number, values: number[]): number[] {
  const packed: number[] = [];
  for (const v of values) {
    packed.push(...encodeVarint(v));
  }
  return encodeLengthDelimited(fieldNumber, packed);
}

function encodePackedFloatField(fieldNumber: number, values: number[]): number[] {
  const packed: number[] = [];
  for (const v of values) {
    packed.push(...encodeFloat32Bytes(v));
  }
  return encodeLengthDelimited(fieldNumber, packed);
}

// ONNX AttributeProto (type: 1=FLOAT, 2=INT, 3=STRING, 6=FLOATS, 7=INTS, 8=STRINGS)
function attrString(name: string, val: string): number[] {
  return [
    ...encodeStringField(1, name),
    ...encodeLengthDelimited(4, textEncoder.encode(val)),
    ...encodeVarintField(20, 3),
  ];
}

function attrInts(name: string, vals: number[]): number[] {
  return [
    ...encodeStringField(1, name),
    ...encodePackedInt64Field(8, vals),
    ...encodeVarintField(20, 7),
  ];
}

function attrFloats(name: string, vals: number[]): number[] {
  return [
    ...encodeStringField(1, name),
    ...encodePackedFloatField(7, vals),
    ...encodeVarintField(20, 6),
  ];
}

function attrStrings(name: string, vals: string[]): number[] {
  const out = [...encodeStringField(1, name)];
  for (const s of vals) {
    out.push(...encodeLengthDelimited(9, textEncoder.encode(s)));
  }
  out.push(...encodeVarintField(20, 8));
  return out;
}

function encodeTensorValueInfo(
  name: string,
  elemType: 1 | 7, // 1=FLOAT, 7=INT64
  dims: number[]
): number[] {
  const shapeParts: number[] = [];
  for (const d of dims) {
    const dimMsg = encodeVarintField(1, d);
    shapeParts.push(...encodeLengthDelimited(1, dimMsg));
  }
  const tensorType = [
    ...encodeVarintField(1, elemType),
    ...encodeLengthDelimited(2, shapeParts),
  ];
  const typeProto = encodeLengthDelimited(1, tensorType);
  return [...encodeStringField(1, name), ...encodeLengthDelimited(2, typeProto)];
}

export interface OnnxTreeExportParams {
  modelName: string;
  modelVersion: number;
  featureCount: number;
  baseLogit: number;
  trees: CandleBoostTreeNode[];
}

export function exportBoostedTreesToOnnxBinary(params: OnnxTreeExportParams): Uint8Array {
  const treeIds: number[] = [];
  const nodeIds: number[] = [];
  const featureIds: number[] = [];
  const values: number[] = [];
  const hitrates: number[] = [];
  const modes: string[] = [];
  const trueNodeIds: number[] = [];
  const falseNodeIds: number[] = [];
  const missingTracksTrue: number[] = [];

  const classTreeIds: number[] = [];
  const classNodeIds: number[] = [];
  const classIds: number[] = [];
  const classWeights: number[] = [];

  const effectiveTrees: CandleBoostTreeNode[] =
    params.trees.length > 0 ? params.trees : [{ isLeaf: true, leafValue: 0 }];

  for (let t = 0; t < effectiveTrees.length; t++) {
    let localNodeCounter = 0;

    const visit = (node: CandleBoostTreeNode): number => {
      const myId = localNodeCounter++;
      const slot = treeIds.length;

      treeIds.push(t);
      nodeIds.push(myId);
      hitrates.push(1.0);
      missingTracksTrue.push(0);

      if (node.isLeaf || node.featureIndex === undefined || node.threshold === undefined) {
        featureIds.push(0);
        values.push(0);
        modes.push('LEAF');
        trueNodeIds.push(0);
        falseNodeIds.push(0);

        classTreeIds.push(t);
        classNodeIds.push(myId);
        classIds.push(1);
        classWeights.push(Number.isFinite(node.leafValue) ? Number(node.leafValue) : 0);
      } else {
        const clampedFeat = Math.max(
          0,
          Math.min(params.featureCount - 1, Math.round(node.featureIndex))
        );
        featureIds.push(clampedFeat);
        values.push(node.threshold);
        modes.push('BRANCH_LEQ');
        // Reserve child slots, fill after recursion
        trueNodeIds.push(0);
        falseNodeIds.push(0);

        const leftId = visit(node.left ?? { isLeaf: true, leafValue: 0 });
        const rightId = visit(node.right ?? { isLeaf: true, leafValue: 0 });
        trueNodeIds[slot] = leftId;
        falseNodeIds[slot] = rightId;
      }

      return myId;
    };

    visit(effectiveTrees[t]);
  }

  // Build TreeEnsembleClassifier node (domain: ai.onnx.ml)
  const nodeAttrs: number[][] = [
    attrStrings('nodes_modes', modes),
    attrInts('nodes_treeids', treeIds),
    attrInts('nodes_nodeids', nodeIds),
    attrInts('nodes_featureids', featureIds),
    attrFloats('nodes_values', values),
    attrFloats('nodes_hitrates', hitrates),
    attrInts('nodes_truenodeids', trueNodeIds),
    attrInts('nodes_falsenodeids', falseNodeIds),
    attrInts('nodes_missing_value_tracks_true', missingTracksTrue),
    attrInts('class_treeids', classTreeIds),
    attrInts('class_nodeids', classNodeIds),
    attrInts('class_ids', classIds),
    attrFloats('class_weights', classWeights),
    attrInts('classlabels_int64s', [0, 1]),
    attrFloats('base_values', [0.0, Number.isFinite(params.baseLogit) ? params.baseLogit : 0.0]),
    attrString('post_transform', 'SOFTMAX'),
  ];

  const treeNodeProto: number[] = [
    ...encodeStringField(1, 'float_input'),
    ...encodeStringField(2, 'label'),
    ...encodeStringField(2, 'probabilities'),
    ...encodeStringField(3, 'omega_xgb_candle_tree_ensemble'),
    ...encodeStringField(4, 'TreeEnsembleClassifier'),
    ...nodeAttrs.flatMap((a) => encodeLengthDelimited(5, a)),
    ...encodeStringField(7, 'ai.onnx.ml'),
  ];

  const graphProto: number[] = [
    ...encodeLengthDelimited(1, treeNodeProto),
    ...encodeStringField(2, params.modelName || 'omega_candle_pattern_tensor'),
    ...encodeLengthDelimited(11, encodeTensorValueInfo('float_input', 1, [1, params.featureCount])),
    ...encodeLengthDelimited(12, encodeTensorValueInfo('label', 7, [1])),
    ...encodeLengthDelimited(12, encodeTensorValueInfo('probabilities', 1, [1, 2])),
  ];

  const opsetDefault = [
    ...encodeStringField(1, ''),
    ...encodeVarintField(2, 17),
  ];
  const opsetMl = [
    ...encodeStringField(1, 'ai.onnx.ml'),
    ...encodeVarintField(2, 3),
  ];

  const modelProto: number[] = [
    ...encodeVarintField(1, 8), // ir_version = 8
    ...encodeLengthDelimited(2, opsetDefault),
    ...encodeLengthDelimited(2, opsetMl),
    ...encodeStringField(4, 'OMEGA_NIO_CandlePatternTensor'),
    ...encodeStringField(5, '1.0.0'),
    ...encodeLengthDelimited(7, graphProto),
    ...encodeVarintField(8, Math.max(1, Math.round(params.modelVersion))),
  ];

  return new Uint8Array(modelProto);
}
