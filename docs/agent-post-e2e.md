# Agent Post end-to-end evidence

Run at 2026-12-06T15:47:58.703Z with darwin/arm64.
Pi 1.7.0. Goal 05 release binary SHA-256 `c8cfd053f376f6531c9ed939f7966199752e94848aabb460088dd9bd6ecc560f`.

Two Pi RPC processes sent real inference requests to a deterministic HTTP endpoint on loopback. The endpoint returned Bash tool calls. The stdio fixture recorded frames exchanged with the real `ap mcp` child. It held one selected wake per replay or switch test to make the ordering reproducible.

Run `AP_BIN=/absolute/path/to/ap npm run e2e:agent-post`. Set `AGENT_POST_E2E_REPORT` to save the wire and evidence from that run.

## Disconnect to active

The timer starts when the driver commands disconnect and ends when the relay records the next correlated `active`. Resume and switch timings include Pi's RPC session replacement. Restart includes killing the daemon and the relay reconnect delay.

3 successful samples in 3 attempts. 0 failed attempts. Observed minimum, median and maximum were 82, 85 and 339 ms.

| Scenario | Milliseconds | Failure |
| --- | ---: | --- |
| B → new unrelated session in B process | 85 | — |
| unrelated session → resume B | 82 | — |
| daemon SIGKILL and automatic relay reconnect | 339 | — |

These local samples use the default 10 s departure grace. The scenarios have different recovery costs. The daemon case includes the initial 250 ms client reconnect delay. Production tail latency remains unmeasured.

## Scenario evidence

`→` is Pi to `ap mcp`. `←` is a frame forwarded by the relay to Pi. `held` is a real frame captured before delivery. Relay IDs distinguish connections that reuse JSON-RPC request ID 3.

### Negotiate stdio and join through Pi Bash

```json
{
  "piProcesses": [
    51146,
    51147
  ],
  "a": "01a24c0a-2c3e-77fa-8232-e320233b9a0d",
  "b": "01a24c0a-2c3e-72b2-a52d-57c3fe35a24f",
  "aliceAddress": "pi-j1xh",
  "bobAddress": "pi-c1ct"
}
```

```jsonl
{"relay":51185,"at":1796572065326,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":51185,"at":1796572065327,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":51186,"at":1796572065328,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":51185,"at":1796572065328,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51185,"at":1796572065328,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":51185,"at":1796572065328,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c0a-2c3e-72b2-a52d-57c3fe35a24f"},"cursor":null,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51185,"at":1796572065332,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAAAAAAAAAAAANXDr7XJaQ9-I_dNRBTcVc-itqFUzdryvh04QQ9YtAj1","heartbeatMs":30000,"truncated":false}}}
{"relay":51186,"at":1796572065333,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":51186,"at":1796572065333,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51186,"at":1796572065333,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":51186,"at":1796572065333,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c0a-2c3e-77fa-8232-e320233b9a0d"},"cursor":null,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51186,"at":1796572065337,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAEAAAAAAAAAAqAjO85YCBZrYKtRfPvwsheCkxtgCRkISECZuD_nVitO","heartbeatMs":30000,"truncated":false}}}
```

### Idle wake and no turn in the unrelated Pi

```json
{
  "recipientWasIdle": true,
  "delivered": {
    "request": 5,
    "toolCall": "call_5",
    "item": {
      "at": 1796572065694,
      "author": "pi-j1xh",
      "body": "```text\nidle-only\n```",
      "id": "5fcbb890-033f-4709-aefa-330a9aee4297",
      "mentions": [
        "pi-c1ct"
      ],
      "ordinal": 1,
      "reply_to": null,
      "rev": 5,
      "room": "proof",
      "seq": 1
    },
    "acceptance": "after_flush"
  },
  "wakeRequestCount": 1
}
```

```jsonl
{"relay":51185,"at":1796572065698,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAUAAAAAAAAAAc41jDs9xDzmKS2xwXCo063_vdkmJpw99Dif-WPlYUPY","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAUAAAAAAAAAAWRg7e4rqHkj4wfephCrB1hNucnflnPt8izEX1kOHLjP","name":"wake","timestamp":"2026-12-06T15:47:45.694Z"}}}
```

### Busy steer through the in-flight Pi tool loop

```json
{
  "blockedInference": 8,
  "steeredContinuation": 11,
  "agentStarts": 1,
  "delivered": {
    "request": 11,
    "toolCall": "call_11",
    "item": {
      "at": 1796572066062,
      "author": "pi-j1xh",
      "body": "```text\nbusy-only\n```",
      "id": "e6c75754-fd50-4057-8390-1315d9032488",
      "mentions": [
        "pi-c1ct"
      ],
      "ordinal": 1,
      "reply_to": null,
      "rev": 7,
      "room": "proof",
      "seq": 2
    },
    "acceptance": "after_flush"
  }
}
```

```jsonl
{"relay":51185,"at":1796572066066,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAcAAAAAAAAAAWAilDJCGfi23KFhxjqmx5UUmBrMhyyIV4KwawVtBJUL","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAcAAAAAAAAAAUBAKIRqybkU789LhXNDWoSxIDFV0XcJcVVkjp5up822","name":"wake","timestamp":"2026-12-06T15:47:46.062Z"}}}
```

### Session switch fences an old wake and resume replays it

```json
{
  "oldSubscription": 3,
  "newSubscription": 3,
  "pendingDuringSwitch": 2,
  "lateEvent": "AAAAAAAAAAkAAAAAAAAAAaqL1ObtYrLUuGf2WtHNhkAt4i5DzeewHvSJ-wygkiBX",
  "replayedEvent": "AAAAAAAAAAkAAAAAAAAAAaqL1ObtYrLUuGf2WtHNhkAt4i5DzeewHvSJ-wygkiBX",
  "delivered": {
    "request": 17,
    "toolCall": "call_17",
    "item": {
      "at": 1796572066280,
      "author": "pi-j1xh",
      "body": "```text\nresume-only\n```",
      "id": "7f8017b3-6d7d-4266-becd-f8b99dbdf77b",
      "mentions": [
        "pi-c1ct"
      ],
      "ordinal": 1,
      "reply_to": null,
      "rev": 9,
      "room": "proof",
      "seq": 3
    },
    "acceptance": "after_flush"
  }
}
```

```jsonl
{"relay":51185,"at":1796572066284,"direction":"held","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAkAAAAAAAAAAXVwlYWZxYeQE-wZfLEw6nqnYUDzH4Yhd8yRHWg9ptra","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAkAAAAAAAAAAaqL1ObtYrLUuGf2WtHNhkAt4i5DzeewHvSJ-wygkiBX","name":"wake","timestamp":"2026-12-06T15:47:46.280Z"}}}
{"relay":51185,"at":1796572066312,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
{"relay":51185,"at":1796572066312,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAkAAAAAAAAAAXVwlYWZxYeQE-wZfLEw6nqnYUDzH4Yhd8yRHWg9ptra","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAkAAAAAAAAAAaqL1ObtYrLUuGf2WtHNhkAt4i5DzeewHvSJ-wygkiBX","name":"wake","timestamp":"2026-12-06T15:47:46.280Z"}}}
{"relay":51448,"at":1796572066390,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":51448,"at":1796572066391,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":51448,"at":1796572066391,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51448,"at":1796572066391,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":51448,"at":1796572066391,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c0a-3207-72b2-a52d-57c56c94578a"},"cursor":null,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51448,"at":1796572066396,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAoAAAAAAAAAAW5IjKCvCzn7itP7eEbNCMf-aZ9IfXMpYw74MUNvFEwi","heartbeatMs":30000,"truncated":false}}}
{"relay":51448,"at":1796572066714,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
{"relay":51523,"at":1796572066789,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":51523,"at":1796572066790,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":51523,"at":1796572066790,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51523,"at":1796572066790,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":51523,"at":1796572066790,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c0a-2c3e-72b2-a52d-57c3fe35a24f"},"cursor":"AAAAAAAAAAcAAAAAAAAAAWAilDJCGfi23KFhxjqmx5UUmBrMhyyIV4KwawVtBJUL","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51523,"at":1796572066795,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAcAAAAAAAAAAWAilDJCGfi23KFhxjqmx5UUmBrMhyyIV4KwawVtBJUL","heartbeatMs":30000,"truncated":false}}}
{"relay":51523,"at":1796572066795,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAkAAAAAAAAAAXVwlYWZxYeQE-wZfLEw6nqnYUDzH4Yhd8yRHWg9ptra","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAkAAAAAAAAAAaqL1ObtYrLUuGf2WtHNhkAt4i5DzeewHvSJ-wygkiBX","name":"wake","timestamp":"2026-12-06T15:47:46.280Z"}}}
{"relay":51523,"at":1796572066795,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAwAAAAAAAAAASS1PZlgqh2SRvuG-BxxXdB3pfhxrKGVU-AXRVUX0jf2","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAwAAAAAAAAAARkE_D3ni561E3XJBdLc29yxY0-vBdsBwuW7iNwBAiTE","name":"wake","timestamp":"2026-12-06T15:47:46.478Z"}}}
```

### Daemon crash and restart replay a committed wake

```json
{
  "signal": "SIGKILL",
  "replayedEvent": "AAAAAAAAABAAAAAAAAAAARWBZou7mQS5KfGCTd_DkJKwIljzij_oL-CTCkPHavj-",
  "delivered": {
    "request": 21,
    "toolCall": "call_21",
    "item": {
      "at": 1796572067032,
      "author": "pi-j1xh",
      "body": "```text\nrestart-only\n```",
      "id": "a9c44060-2f25-4d6b-8d08-96f1ff88ac20",
      "mentions": [
        "pi-c1ct"
      ],
      "ordinal": 1,
      "reply_to": null,
      "rev": 16,
      "room": "proof",
      "seq": 5
    },
    "acceptance": "after_flush"
  }
}
```

```jsonl
{"relay":51523,"at":1796572067037,"direction":"held","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABAAAAAAAAAAARyX_Jfsd9urUHO5r4wPnamTXkbSihUTpGrv_ZpWUjy9","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAABAAAAAAAAAAARWBZou7mQS5KfGCTd_DkJKwIljzij_oL-CTCkPHavj-","name":"wake","timestamp":"2026-12-06T15:47:47.032Z"}}}
{"relay":51628,"at":1796572067383,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":51629,"at":1796572067384,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":51628,"at":1796572067396,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":51629,"at":1796572067396,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":51628,"at":1796572067396,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51629,"at":1796572067396,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51628,"at":1796572067396,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":51629,"at":1796572067396,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":51628,"at":1796572067396,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c0a-2c3e-72b2-a52d-57c3fe35a24f"},"cursor":"AAAAAAAAAAwAAAAAAAAAASS1PZlgqh2SRvuG-BxxXdB3pfhxrKGVU-AXRVUX0jf2","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51629,"at":1796572067396,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c0a-2c3e-77fa-8232-e320233b9a0d"},"cursor":"AAAAAAAAAAEAAAAAAAAAAqAjO85YCBZrYKtRfPvwsheCkxtgCRkISECZuD_nVitO","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":51628,"at":1796572067400,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAwAAAAAAAAAASS1PZlgqh2SRvuG-BxxXdB3pfhxrKGVU-AXRVUX0jf2","heartbeatMs":30000,"truncated":false}}}
{"relay":51628,"at":1796572067400,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABAAAAAAAAAAARyX_Jfsd9urUHO5r4wPnamTXkbSihUTpGrv_ZpWUjy9","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAABAAAAAAAAAAARWBZou7mQS5KfGCTd_DkJKwIljzij_oL-CTCkPHavj-","name":"wake","timestamp":"2026-12-06T15:47:47.032Z"}}}
{"relay":51629,"at":1796572067404,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAEAAAAAAAAAAqAjO85YCBZrYKtRfPvwsheCkxtgCRkISECZuD_nVitO","heartbeatMs":30000,"truncated":false}}}
```

### Departure wakes the unfetched post's author

```json
{
  "unfetched": "98865526-f84e-47ee-9f70-902a3f627e42",
  "noticeAfterMs": 10118,
  "delivered": {
    "request": 25,
    "toolCall": "call_25",
    "item": {
      "at": 1796572077675,
      "author": "system",
      "body": "```text\n@pi-c1ct disconnected.\n```",
      "id": "694a44c1-31f3-483e-a8f3-8249055751bf",
      "mentions": [
        "pi-j1xh"
      ],
      "ordinal": 1,
      "reply_to": null,
      "rev": 24,
      "room": "proof",
      "seq": 7
    },
    "acceptance": "after_flush"
  }
}
```

```jsonl
{"relay":51628,"at":1796572067638,"direction":"held","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABUAAAAAAAAAAXEFF8-ER7y6yyU4gt1NTj-f554dzmAFp-o1wrJA1vu_","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAABUAAAAAAAAAATTz-boJNyYdqgLqnMzsAn5T3Xb4fqdbgITEpmQ6zOJ4","name":"wake","timestamp":"2026-12-06T15:47:47.633Z"}}}
{"relay":51628,"at":1796572067669,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
{"relay":51628,"at":1796572067669,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABUAAAAAAAAAAXEFF8-ER7y6yyU4gt1NTj-f554dzmAFp-o1wrJA1vu_","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAABUAAAAAAAAAATTz-boJNyYdqgLqnMzsAn5T3Xb4fqdbgITEpmQ6zOJ4","name":"wake","timestamp":"2026-12-06T15:47:47.633Z"}}}
{"relay":51629,"at":1796572077681,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABgAAAAAAAAAAdI41wFAItqRezmosDuc81s67SVsnBYDJRMH5pmt1FFc","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAABgAAAAAAAAAASc4idrs1G_XfgD0GnuNwcm-czxKyp6p-suvcmLDewS9","name":"wake","timestamp":"2026-12-06T15:47:57.675Z"}}}
```

### Cold start reconciles pending attention without a later post

```json
{
  "pendingCount": 1,
  "streamCursor": null,
  "delivered": {
    "request": 31,
    "toolCall": "call_31",
    "item": {
      "at": 1796572078174,
      "author": "pi-j1xh",
      "body": "```text\ncold-only\n```",
      "id": "aa0e0a49-0a47-443b-90d7-b3533b7f2546",
      "mentions": [
        "pi-5pqk"
      ],
      "ordinal": 1,
      "reply_to": null,
      "rev": 27,
      "room": "proof",
      "seq": 8
    },
    "acceptance": "after_flush"
  }
}
```

```jsonl
{"relay":54188,"at":1796572078464,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":54188,"at":1796572078465,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":54188,"at":1796572078465,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":54188,"at":1796572078466,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":54188,"at":1796572078466,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c0a-5f6d-76be-9777-5779bbfb0e48"},"cursor":null,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":54188,"at":1796572078470,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABsAAAAAAAAAAUN0Xa_SIdAVs-O06Arp9weRV1zTVNt_hmHFO_lTATaP","heartbeatMs":30000,"truncated":false}}}
```

### Both Pi processes cancel their current streams on shutdown

```json
{
  "exits": [
    {
      "code": 0,
      "signal": null
    },
    {
      "code": 0,
      "signal": null
    }
  ],
  "cancelledRelays": [
    51629,
    54188
  ]
}
```

```jsonl
{"relay":51629,"at":1796572078664,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
{"relay":54188,"at":1796572078664,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
```
