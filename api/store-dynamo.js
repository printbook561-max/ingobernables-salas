// Almacén clave-valor sobre DynamoDB (tabla única). Misma interfaz que MemoryStore.
//   pk = tipo (lo que va antes del primer ":"), sk = clave completa, v = valor, exp = caducidad (TTL).
// Así list(prefijo) es una Query por pk con begins_with(sk), sin escaneos.
// El SDK v3 viene incluido en el runtime de Node.js de Lambda: no hace falta empaquetarlo.

import { DynamoDBClient, GetItemCommand, PutItemCommand, DeleteItemCommand, QueryCommand } from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";

const ahora = () => Math.floor(Date.now() / 1000);
const pkDe = (key) => key.split(":")[0];

export class DynamoStore {
  constructor(table, client = new DynamoDBClient({})) {
    this.table = table;
    this.db = client;
  }

  #vivo(item) { return item && (!item.exp || item.exp > ahora()); }

  async get(key) {
    const r = await this.db.send(new GetItemCommand({ TableName: this.table, Key: marshall({ pk: pkDe(key), sk: key }), ConsistentRead: true }));
    const item = r.Item && unmarshall(r.Item);
    return this.#vivo(item) ? item.v : null;
  }

  #item(key, value, ttlSeconds) {
    const item = { pk: pkDe(key), sk: key, v: value };
    if (ttlSeconds) item.exp = ahora() + ttlSeconds;
    return marshall(item, { removeUndefinedValues: true, convertClassInstanceToMap: true });
  }

  async put(key, value, { ttlSeconds } = {}) {
    await this.db.send(new PutItemCommand({ TableName: this.table, Item: this.#item(key, value, ttlSeconds) }));
  }

  /** Escribe solo si no existe (o si lo que había ya caducó). Atómico gracias a la condición. */
  async putIfAbsent(key, value, { ttlSeconds } = {}) {
    try {
      await this.db.send(new PutItemCommand({
        TableName: this.table,
        Item: this.#item(key, value, ttlSeconds),
        ConditionExpression: "attribute_not_exists(sk) OR (attribute_exists(#e) AND #e < :ahora)",
        ExpressionAttributeNames: { "#e": "exp" },
        ExpressionAttributeValues: marshall({ ":ahora": ahora() }),
      }));
      return true;
    } catch (e) {
      if (e.name === "ConditionalCheckFailedException") return false;
      throw e;
    }
  }

  async del(key) {
    await this.db.send(new DeleteItemCommand({ TableName: this.table, Key: marshall({ pk: pkDe(key), sk: key }) }));
  }

  async list(prefix) {
    const out = [];
    let start;
    do {
      const r = await this.db.send(new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)",
        ExpressionAttributeValues: marshall({ ":pk": pkDe(prefix), ":p": prefix }),
        ExclusiveStartKey: start,
        ConsistentRead: true,
      }));
      for (const raw of r.Items ?? []) {
        const item = unmarshall(raw);
        if (this.#vivo(item)) out.push({ key: item.sk, value: item.v });
      }
      start = r.LastEvaluatedKey;
    } while (start);
    return out;
  }
}
