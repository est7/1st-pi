# Agent Post end-to-end evidence

Run at 2026-12-06T16:01:53.640Z with darwin/arm64.
Pi 1.7.0. Goal 05 release binary SHA-256 `c8cfd053f376f6531c9ed939f7966199752e94848aabb460088dd9bd6ecc560f`.

Two Pi RPC processes sent real inference requests to a deterministic HTTP endpoint on loopback. The endpoint returned Bash tool calls. The stdio fixture recorded frames exchanged with the real `ap mcp` child. It delayed selected wake frames and one CLI response to reproduce specific event orderings.

Run `AP_BIN=/absolute/path/to/ap npm run e2e:agent-post`. Set `AGENT_POST_E2E_REPORT` to save the wire and evidence from that run.

## Disconnect to active

The timer starts when the driver commands disconnect and ends when the relay records the next correlated `active`. Resume and switch timings include Pi's RPC session replacement. Restart includes killing the daemon and the relay reconnect delay.

3 successful samples in 3 attempts. 0 failed attempts. Observed minimum, median and maximum were 85, 86 and 342 ms.

| Scenario | Milliseconds | Failure |
| --- | ---: | --- |
| B → new unrelated session in B process | 86 | — |
| unrelated session → resume B | 85 | — |
| daemon SIGKILL and automatic relay reconnect | 342 | — |

These local samples use the default 10 s departure grace. The scenarios have different recovery costs. The daemon case includes the initial 250 ms client reconnect delay. Production tail latency remains unmeasured.

## Scenario evidence

`→` is Pi to `ap mcp`. `←` is a frame forwarded by the relay to Pi. `held` is a real frame captured before delivery. Relay IDs distinguish connections that reuse JSON-RPC request ID 3.

### Negotiate stdio and join through Pi Bash

```json
{
  "piProcesses": [
    39831,
    39832
  ],
  "a": "01a24c16-e7d5-700e-badb-9251fb1bd78f",
  "b": "01a24c16-e7d5-7241-b6e3-b54a99f608f0",
  "aliceAddress": "pi-5col",
  "bobAddress": "pi-f4fo"
}
```

```jsonl
{"relay":39874,"at":1796572899673,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":39873,"at":1796572899674,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":39874,"at":1796572899674,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":39873,"at":1796572899675,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":39874,"at":1796572899675,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":39874,"at":1796572899675,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":39873,"at":1796572899675,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":39874,"at":1796572899675,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c16-e7d5-7241-b6e3-b54a99f608f0"},"cursor":null,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":39873,"at":1796572899675,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":39873,"at":1796572899675,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c16-e7d5-700e-badb-9251fb1bd78f"},"cursor":null,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":39874,"at":1796572899680,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAAAAAAAAAAAAKahGC_kuwNmxTXN2aWJAFuATUfnKz-uMPc860CLmJ2i","heartbeatMs":30000,"truncated":false}}}
{"relay":39873,"at":1796572899684,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAEAAAAAAAAAAl7aynizrlf4-k9lZ0VCq1Hd5AfZJaKeIJ-YOaI4iBsb","heartbeatMs":30000,"truncated":false}}}
```

### Idle wake and no turn in the unrelated Pi

```json
{
  "recipientWasIdle": true,
  "delivered": {
    "request": 5,
    "toolCall": "call_5",
    "item": {
      "at": 1796572900044,
      "author": "pi-5col",
      "body": "```text\nidle-only\n```",
      "id": "9076f5e8-9f1d-4f1b-a805-7270aa58e0d2",
      "mentions": [
        "pi-f4fo"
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
{"relay":39874,"at":1796572900050,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAUAAAAAAAAAAbWRZR3FZFvLoLtrVFrX9nBOF4ByckabEsDYTSuZscg2","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAUAAAAAAAAAAQhrDKulUEO3pkCdPnf7K1fIQ5CxzNIefp0FCxToVwKW","name":"wake","timestamp":"2026-12-06T16:01:40.044Z"}}}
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
      "at": 1796572900405,
      "author": "pi-5col",
      "body": "```text\nbusy-only\n```",
      "id": "daef6434-4344-4bc9-8624-708e2cd8c820",
      "mentions": [
        "pi-f4fo"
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
{"relay":39874,"at":1796572900408,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAcAAAAAAAAAASyK-KVIJlzd7q8rRm9mzMuB9QiDsBH2RNCOVGRHlOaO","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAcAAAAAAAAAATh83b2SJkK98m0LMEapb3RL5oUUShEDrvQc_Y3ColFq","name":"wake","timestamp":"2026-12-06T16:01:40.405Z"}}}
```

### Session switch fences an old wake and resume replays it

```json
{
  "oldSubscription": 3,
  "newSubscription": 3,
  "pendingDuringSwitch": 2,
  "lateEvent": "AAAAAAAAAAkAAAAAAAAAAc70TcVWdIrM9MGfQlkeuj1wWLgpEwwIBzupeUEalwTq",
  "replayedEvent": "AAAAAAAAAAkAAAAAAAAAAc70TcVWdIrM9MGfQlkeuj1wWLgpEwwIBzupeUEalwTq",
  "delivered": {
    "request": 17,
    "toolCall": "call_17",
    "item": {
      "at": 1796572900624,
      "author": "pi-5col",
      "body": "```text\nresume-only\n```",
      "id": "2ad07d17-d5ad-4fa5-acbc-43bdac6552d2",
      "mentions": [
        "pi-f4fo"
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
{"relay":39874,"at":1796572900629,"direction":"held","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAkAAAAAAAAAAQTVr3hGVK0KyLr6_3gOFV4EXXKJK49CFbyL_cxzmj-8","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAkAAAAAAAAAAc70TcVWdIrM9MGfQlkeuj1wWLgpEwwIBzupeUEalwTq","name":"wake","timestamp":"2026-12-06T16:01:40.624Z"}}}
{"relay":39874,"at":1796572900651,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
{"relay":39874,"at":1796572900651,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAkAAAAAAAAAAQTVr3hGVK0KyLr6_3gOFV4EXXKJK49CFbyL_cxzmj-8","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAkAAAAAAAAAAc70TcVWdIrM9MGfQlkeuj1wWLgpEwwIBzupeUEalwTq","name":"wake","timestamp":"2026-12-06T16:01:40.624Z"}}}
{"relay":40155,"at":1796572900730,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":40155,"at":1796572900732,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":40155,"at":1796572900732,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":40155,"at":1796572900732,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":40155,"at":1796572900732,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c16-ed2a-7241-b6e3-b54c4b6a5bb8"},"cursor":null,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":40155,"at":1796572900736,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAoAAAAAAAAAATAFMUwSV_GqBPAuHzNaD6Kk8q2ylEXzJ9HlLzElhXi4","heartbeatMs":30000,"truncated":false}}}
{"relay":40155,"at":1796572901061,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
{"relay":40240,"at":1796572901139,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":40240,"at":1796572901140,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":40240,"at":1796572901141,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":40240,"at":1796572901141,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":40240,"at":1796572901141,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c16-e7d5-7241-b6e3-b54a99f608f0"},"cursor":"AAAAAAAAAAcAAAAAAAAAASyK-KVIJlzd7q8rRm9mzMuB9QiDsBH2RNCOVGRHlOaO","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":40240,"at":1796572901145,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAcAAAAAAAAAASyK-KVIJlzd7q8rRm9mzMuB9QiDsBH2RNCOVGRHlOaO","heartbeatMs":30000,"truncated":false}}}
{"relay":40240,"at":1796572901145,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAkAAAAAAAAAAQTVr3hGVK0KyLr6_3gOFV4EXXKJK49CFbyL_cxzmj-8","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAkAAAAAAAAAAc70TcVWdIrM9MGfQlkeuj1wWLgpEwwIBzupeUEalwTq","name":"wake","timestamp":"2026-12-06T16:01:40.624Z"}}}
{"relay":40240,"at":1796572901146,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAwAAAAAAAAAAWR2Qr6SvIxOEM6iHE21kwAXdUGCRxPIXHSOKZ0_wBPH","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAAAwAAAAAAAAAAXofs3YShq6fFj2m0k67O8vFmDW73RGPDW5LZ1gS3aIG","name":"wake","timestamp":"2026-12-06T16:01:40.815Z"}}}
```

### Daemon crash and restart replay a committed wake

```json
{
  "signal": "SIGKILL",
  "replayedEvent": "AAAAAAAAABAAAAAAAAAAATVfNzWF7baiBkAjkpET7wa_GaU9AFnaCVfdkB24rJGL",
  "delivered": {
    "request": 21,
    "toolCall": "call_21",
    "item": {
      "at": 1796572901394,
      "author": "pi-5col",
      "body": "```text\nrestart-only\n```",
      "id": "059e1a45-e9b0-4a72-b09f-698be2edcfb7",
      "mentions": [
        "pi-f4fo"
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
{"relay":40240,"at":1796572901398,"direction":"held","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABAAAAAAAAAAAZWfsyGk_FxFXvBU91YbyPJIMix0-E0RpUnlWvi2FcCP","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAABAAAAAAAAAAATVfNzWF7baiBkAjkpET7wa_GaU9AFnaCVfdkB24rJGL","name":"wake","timestamp":"2026-12-06T16:01:41.394Z"}}}
{"relay":40370,"at":1796572901747,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":40371,"at":1796572901747,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":40370,"at":1796572901760,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":40370,"at":1796572901760,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":40370,"at":1796572901760,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":40370,"at":1796572901761,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c16-e7d5-7241-b6e3-b54a99f608f0"},"cursor":"AAAAAAAAAAwAAAAAAAAAAWR2Qr6SvIxOEM6iHE21kwAXdUGCRxPIXHSOKZ0_wBPH","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":40371,"at":1796572901761,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":40371,"at":1796572901761,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":40370,"at":1796572901765,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAwAAAAAAAAAAWR2Qr6SvIxOEM6iHE21kwAXdUGCRxPIXHSOKZ0_wBPH","heartbeatMs":30000,"truncated":false}}}
{"relay":40371,"at":1796572901765,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":40370,"at":1796572901765,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABAAAAAAAAAAAZWfsyGk_FxFXvBU91YbyPJIMix0-E0RpUnlWvi2FcCP","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAABAAAAAAAAAAATVfNzWF7baiBkAjkpET7wa_GaU9AFnaCVfdkB24rJGL","name":"wake","timestamp":"2026-12-06T16:01:41.394Z"}}}
{"relay":40371,"at":1796572901765,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c16-e7d5-700e-badb-9251fb1bd78f"},"cursor":"AAAAAAAAAAEAAAAAAAAAAl7aynizrlf4-k9lZ0VCq1Hd5AfZJaKeIJ-YOaI4iBsb","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":40371,"at":1796572901770,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAAEAAAAAAAAAAl7aynizrlf4-k9lZ0VCq1Hd5AfZJaKeIJ-YOaI4iBsb","heartbeatMs":30000,"truncated":false}}}
```

### Departure wakes the unfetched post's author

```json
{
  "unfetched": "5eecc34e-935b-4f03-ab18-d6b60f5981d0",
  "noticeAfterMs": 10138,
  "delivered": {
    "request": 25,
    "toolCall": "call_25",
    "item": {
      "at": 1796572912058,
      "author": "system",
      "body": "```text\n@pi-f4fo disconnected.\n```",
      "id": "38312da2-ae81-437b-96da-0f53905ebf46",
      "mentions": [
        "pi-5col"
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
{"relay":40370,"at":1796572902015,"direction":"held","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABUAAAAAAAAAAfaqeiB9vyQwK_zfELDH-JUwolId0SQP9eNtQfw5Ny_q","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAABUAAAAAAAAAAaKzwjNBKonGklzVhkKlZ6SYIr_0QFNEEzg-18AXdgEV","name":"wake","timestamp":"2026-12-06T16:01:42.012Z"}}}
{"relay":40370,"at":1796572902040,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
{"relay":40370,"at":1796572902040,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABUAAAAAAAAAAfaqeiB9vyQwK_zfELDH-JUwolId0SQP9eNtQfw5Ny_q","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAABUAAAAAAAAAAaKzwjNBKonGklzVhkKlZ6SYIr_0QFNEEzg-18AXdgEV","name":"wake","timestamp":"2026-12-06T16:01:42.012Z"}}}
{"relay":40371,"at":1796572912063,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABgAAAAAAAAAAX_MG8jRCUwhuKxT6D6UkzUt51s7gcbWV6EJ2BdAhB4-","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAABgAAAAAAAAAAf018k7d3Gubk2-47wZgodIXeb5CXWFpNGArfmC2DBHg","name":"wake","timestamp":"2026-12-06T16:01:52.058Z"}}}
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
      "at": 1796572912557,
      "author": "pi-5col",
      "body": "```text\ncold-only\n```",
      "id": "c1729921-7078-4c04-917e-5bbadf65d260",
      "mentions": [
        "pi-2p6n"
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
{"relay":42760,"at":1796572912824,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":42760,"at":1796572912826,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":42760,"at":1796572912826,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":42760,"at":1796572912826,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":42760,"at":1796572912826,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c17-1ac4-7711-ba29-14f5721e3db9"},"cursor":null,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":42760,"at":1796572912832,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAABsAAAAAAAAAAVnJdmb9OdJLGQQBhKbqI32DVAbLjQClYN7cpuUk_oBB","heartbeatMs":30000,"truncated":false}}}
```

### A wake arrives after the reconciliation snapshot

```json
{
  "snapshotUnread": 0,
  "event": "AAAAAAAAACEAAAAAAAAAAVIhVqjyQEB3Ft6AhYbN2cT1sjqinxikzxTe8UrPnR4a",
  "delivered": {
    "request": 37,
    "toolCall": "call_37",
    "item": {
      "at": 1796572913342,
      "author": "pi-5col",
      "body": "```text\nafter-unread-snapshot\n```",
      "id": "ac059cfa-9da1-4c98-959d-70e5166a636b",
      "mentions": [
        "pi-75mt"
      ],
      "ordinal": 1,
      "reply_to": null,
      "rev": 33,
      "room": "proof",
      "seq": 9
    },
    "acceptance": "after_flush"
  }
}
```

```jsonl
{"relay":42760,"at":1796572913022,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
{"relay":42837,"at":1796572913099,"direction":"→","frame":{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}}
{"relay":42837,"at":1796572913101,"direction":"←","frame":{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"agent-post","version":"0.1.0"}},"capabilities":{"extensions":{"io.modelcontextprotocol/events":{}}},"resultType":"complete","supportedVersions":["2026-07-28"]}}}
{"relay":42837,"at":1796572913101,"direction":"→","frame":{"jsonrpc":"2.0","id":2,"method":"events/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":42837,"at":1796572913101,"direction":"←","frame":{"id":2,"jsonrpc":"2.0","result":{"events":[{"delivery":["push","poll"],"description":"A scoped session has a new attention item.","inputSchema":{"additionalProperties":false,"properties":{"session":{"type":"string"}},"required":["session"],"type":"object"},"name":"wake","payloadSchema":{"additionalProperties":false,"properties":{"hint":{"const":"run: ap read"}},"required":["hint"],"type":"object"}}],"resultType":"complete"}}}
{"relay":42837,"at":1796572913101,"direction":"→","frame":{"jsonrpc":"2.0","id":3,"method":"events/stream","params":{"name":"wake","arguments":{"session":"pi:01a24c17-1d7d-7631-8fa8-0d07065ce916"},"cursor":null,"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}}
{"relay":42837,"at":1796572913105,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/active","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAAB4AAAAAAAAAAVw1WE8OknXa3PAY485GowVhW2FFjllv86rOAbw-FElL","heartbeatMs":30000,"truncated":false}}}
{"relay":42837,"at":1796572913347,"direction":"←","frame":{"jsonrpc":"2.0","method":"notifications/events/event","params":{"_meta":{"io.modelcontextprotocol/subscriptionId":3},"cursor":"AAAAAAAAACEAAAAAAAAAAUvHvy5Zhk03mDUqBEd41zaPdpsLHlNXZgIh4ui6fbv-","data":{"hint":"run: ap read"},"eventId":"AAAAAAAAACEAAAAAAAAAAVIhVqjyQEB3Ft6AhYbN2cT1sjqinxikzxTe8UrPnR4a","name":"wake","timestamp":"2026-12-06T16:01:53.342Z"}}}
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
    40371,
    42837
  ]
}
```

```jsonl
{"relay":42837,"at":1796572913586,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
{"relay":40371,"at":1796572913587,"direction":"→","frame":{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}}
```
