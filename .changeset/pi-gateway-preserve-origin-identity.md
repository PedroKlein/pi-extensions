---
"@pedro_klein/pi-gateway": patch
---

Record each assistant message's originating backend identity (`gatewayOrigin`) when projecting gateway aliases and restore it on cloned request messages before dispatching to the backend provider. Preserves same-model thinking blocks and tool-call thought signatures across multi-turn sessions while keeping foreign signatures distinct after failover.
