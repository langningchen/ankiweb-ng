import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RPC_SERVICES, resolveService, resolveMethod, encodeRequest, decodeResponse, decodeBackendError, lookupType,
} from '../../src/core/proto.ts';
import { AnkiError, AnkiRpcError } from '../../src/runtime/errors.ts';

test('service registry matches core/rpc-services.json numbering', () => {
  assert.equal(RPC_SERVICES.length, 22);
  const decks = resolveService('DecksService');
  assert.equal(decks.name, 'DecksService');
  assert.equal(decks.index, 9);
  const tree = resolveMethod('DecksService', 'DeckTree');
  assert.equal(tree.method.index, 4);
  assert.equal(tree.method.input, 'anki.decks.DeckTreeRequest');
  assert.equal(tree.method.output, 'anki.decks.DeckTreeNode');
  assert.equal(resolveMethod('CollectionService', 'OpenCollection').method.index, 0);
  assert.equal(resolveService('CollectionService').index, 3);
  assert.equal(resolveMethod('SchedulerService', 'AnswerCard').method.index, 4);
});

test('service and method names accept multiple spellings', () => {
  for (const name of ['DecksService', 'decks', 'Decks', 'BackendDecksService', 'decks_service', 'backend_decks_service']) {
    assert.equal(resolveService(name).name, 'DecksService', 'service alias ' + name);
  }
  for (const method of ['DeckTree', 'deckTree', 'deck_tree', 'DECK_TREE']) {
    assert.equal(resolveMethod('DecksService', method).method.name, 'DeckTree', 'method alias ' + method);
  }
  for (const method of ['OpenCollection', 'openCollection', 'open_collection']) {
    assert.equal(resolveMethod('CollectionService', method).method.name, 'OpenCollection');
  }
});

test('unknown services and methods throw helpful protocol errors', () => {
  assert.throws(() => resolveService('NopeService'), (err: unknown) => {
    assert.ok(err instanceof AnkiError);
    assert.equal(err.code, 'protocol');
    assert.match(err.message, /Unknown RPC service/);
    assert.match(err.message, /DecksService/);
    return true;
  });
  assert.throws(() => resolveMethod('DecksService', 'GetDeckTree'), (err: unknown) => {
    assert.ok(err instanceof AnkiError);
    assert.equal(err.code, 'protocol');
    assert.match(err.message, /Unknown RPC method/);
    assert.match(err.message, /DeckTree/);
    return true;
  });
});

test('request encoding and response decoding use camelCase, enum names and long numbers', () => {
  const tree = resolveMethod('DecksService', 'DeckTree');
  const reqBytes = encodeRequest(tree.method, { now: 1_700_000_000_000 });
  // Decode the raw request back to check the wire shape (field 1 varint).
  const reqType = lookupType('anki.decks.DeckTreeRequest');
  const decodedReq = reqType.toObject(reqType.decode(reqBytes), { defaults: true, longs: Number });
  assert.equal(decodedReq.now, 1_700_000_000_000);
  // Empty request for Empty input.
  const current = resolveMethod('DecksService', 'GetCurrentDeck');
  assert.equal(encodeRequest(current.method, undefined).length, 0);
  assert.equal(encodeRequest(current.method, {}).length, 0);
  // Encode a synthetic DeckTreeNode response and decode it as the client would.
  const nodeType = lookupType('anki.decks.DeckTreeNode');
  const wire = nodeType.encode(nodeType.fromObject({
    deckId: '1700000000123',
    name: '日语::JLPT N2',
    level: 2,
    collapsed: true,
    newCount: 5,
    learnCount: 1,
    reviewCount: 9,
    filtered: false,
    children: [{ deckId: 2, name: '日语::JLPT N2::词汇', level: 3, newCount: 5 }],
  })).finish();
  const decoded = decodeResponse(tree.method, wire);
  assert.equal(decoded.deckId, 1700000000123);
  assert.equal(typeof decoded.deckId, 'number');
  assert.equal(decoded.name, '日语::JLPT N2');
  assert.equal(decoded.collapsed, true);
  assert.equal(decoded.newCount, 5);
  const children = decoded.children as Array<Record<string, unknown>>;
  assert.equal(children.length, 1);
  assert.equal(children[0]!.name, '日语::JLPT N2::词汇');
  // Defaults are filled in for absent fields.
  assert.equal(children[0]!.reviewCount, 0);
  // Enum fields accept string names and decode back to names.
  const answer = resolveMethod('SchedulerService', 'AnswerCard');
  const answerBytes = encodeRequest(answer.method, { cardId: 42, rating: 'GOOD' });
  const answerType = lookupType(answer.method.input);
  const answerObj = answerType.toObject(answerType.decode(answerBytes), { defaults: true, enums: String, longs: Number });
  assert.equal(answerObj.rating, 'GOOD');
  assert.equal(answerObj.cardId, 42);
  // Invalid request types are rejected clearly.
  assert.throws(() => encodeRequest(tree.method, [1, 2, 3]), /must be a plain object/);
});

test('BackendError protobufs decode into message + kind', () => {
  const type = lookupType('anki.backend.BackendError');
  const bytes = type.encode(type.fromObject({ message: '数据库存在不一致问题', kind: 'DB_ERROR', context: 'ctx' })).finish();
  const info = decodeBackendError(bytes);
  assert.equal(info.message, '数据库存在不一致问题');
  assert.equal(info.kind, 'DB_ERROR');
  assert.equal(info.context, 'ctx');
  // Garbage bytes never throw.
  const bad = decodeBackendError(new Uint8Array([0xff, 0xff, 0xff]));
  assert.equal(typeof bad.message, 'string');
  assert.equal(bad.kind, 'UNKNOWN');
  // AnkiRpcError keeps structured info.
  const err = new AnkiRpcError({ message: 'boom', kind: 'DB_ERROR', service: 'DecksService', method: 'DeckTree' });
  assert.equal(err.code, 'rpc');
  assert.equal(err.kind, 'DB_ERROR');
  assert.equal(err.service, 'DecksService');
});
