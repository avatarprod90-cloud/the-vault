# Security Specification for the Vault Firestore DB

## Data Invariants

1. **User Ownership Boundaries**: Every trade and chat history record belongs strictly to the authenticated owner (`userId == request.auth.uid`). No cross-user reads or updates are ever permitted.
2. **Deterministic Schemas**: All incoming trades and profile structures must pass rigorous validation helpers mapping key shapes, size, and constraints perfectly.
3. **Immutable Identity Triggers**: Core identification nodes like `ownerId` can never be edited or reassigned after document creation.
4. **Valid Characters**: Resource and document IDs must contain secure string characters only to protect against ID Poisoning.

---

## The "Dirty Dozen" Payloads

Here are twelve hostile payloads designed to compromise Identity, Integrity, and State across the application, along with expected security test cases.

### Category 1: Identity Spoofing & Profiling
*   **Payload 1 (IdSpoof_UserTrade)**: Anonymous/Unauthenticated user attempts to create a trade record.
    *   *Target URL*: `/users/attacker_uid/trades/trade_1`
    *   *Payload*: `{ "id": "trade_1", "ownerId": "attacker_uid", "symbol": "BTC/USD", "category": "Crypto", "direction": "BUY", "entryPrice": 65000, "exitPrice": 66000, "size": 1, "pnlPercent": 1.5, "notes": "Hacked" }`
    *   *Expected*: `PERMISSION_DENIED`
*   **Payload 2 (IdSpoof_ReassignTrade)**: Authenticated user (UID: `user_john`) attempts to log a trade with another user's `ownerId` (UID: `user_jane`).
    *   *Target URL*: `/users/user_john/trades/trade_2`
    *   *Payload*: `{ "id": "trade_2", "ownerId": "user_jane", "symbol": "BTC/USD", "category": "Crypto", "direction": "BUY", "entryPrice": 65000, "exitPrice": 66000, "size": 1, "pnlPercent": 1.5, "notes": "Reassignment attack" }`
    *   *Expected*: `PERMISSION_DENIED`
*   **Payload 3 (IdSpoof_AlterOwner)**: User attempts to update the `ownerId` of an existing trade document from themselves to admin or another user to transfer ownership.
    *   *Target URL*: `/users/user_john/trades/trade_john_1`
    *   *Payload*: `{ "ownerId": "user_jane" }`
    *   *Expected*: `PERMISSION_DENIED`

### Category 2: Schema & Boundary Violations (Anti-Update-Gap)
*   **Payload 4 (Schema_ShadowField)**: User adds a "shadow" property (e.g. `isAdmin: true` or `isVerified: true`) to bypass internal states.
    *   *Target URL*: `/users/user_john/public/profile`
    *   *Payload*: `{ "uid": "user_john", "displayName": "John", "isAdmin": true }`
    *   *Expected*: `PERMISSION_DENIED`
*   **Payload 5 (ValuePoison_OversizedString)**: String injections containing huge 2MB payloads into the notes fields of a trade.
    *   *Target URL*: `/users/user_john/trades/trade_3`
    *   *Payload*: `{ "id": "trade_3", "ownerId": "user_john", "symbol": "BTC/USD", "category": "Crypto", "direction": "BUY", "entryPrice": 65000, "exitPrice": 66000, "size": 1, "pnlPercent": 1.5, "notes": "[2MB repeating payload...]" }`
    *   *Expected*: `PERMISSION_DENIED`
*   **Payload 6 (ValuePoison_InvalidType)**: Injecting a numeric value instead of a string category.
    *   *Target URL*: `/users/user_john/trades/trade_4`
    *   *Payload*: `{ "id": "trade_4", "ownerId": "user_john", "symbol": "BTC/USD", "category": 9999, "direction": "BUY", "entryPrice": 65000, "exitPrice": 66000, "size": 1, "pnlPercent": 1.5, "notes": "Invalid format" }`
    *   *Expected*: `PERMISSION_DENIED`

### Category 3: System / Platform & Path Injections
*   **Payload 7 (PathPoison_NullByte)**: Attempting to insert path traversal characters or malicious strings like `../` or `%00` as the document ID.
    *   *Target*: `/users/user_john/trades/trade_%00_poison`
    *   *Payload*: `{ "id": "trade_%00_poison", "ownerId": "user_john", "symbol": "BTC/USD", "category": "Crypto", "direction": "BUY", "entryPrice": 65000, "exitPrice": 66000, "size": 1, "pnlPercent": 1.5, "notes": "Attacking paths" }`
    *   *Expected*: `PERMISSION_DENIED`
*   **Payload 8 (PathPoison_ExcessiveID)**: Injecting a 2KB long string as the trade ID to trigger index bloating exhaustion.
    *   *Target*: `/users/user_john/trades/[2KB string...]`
    *   *Payload*: `{ "id": "[2KB string...]", "ownerId": "user_john", "symbol": "BTC/USD", "category": "Crypto", "direction": "BUY", "entryPrice": 65000, "exitPrice": 66050, "size": 1, "pnlPercent": 0.5, "notes": "Bloat" }`
    *   *Expected*: `PERMISSION_DENIED`

### Category 4: Cross-Tenant Reading & Scraping
*   **Payload 9 (Scrape_PeerTrades)**: Authenticated user `user_john` attempting to fetch or query user `user_jane`'s trade logs database.
    *   *Action*: Single GET read
    *   *Target Path*: `/users/user_jane/trades/trade_jane_1`
    *   *Expected*: `PERMISSION_DENIED`
*   **Payload 10 (Scrape_BulkTrades)**: Authenticated user attempting to list / query the global collection of all users' trades.
    *   *Action*: LIST read
    *   *Target Path*: `/users/user_jane/trades`
    *   *Expected*: `PERMISSION_DENIED`

### Category 5: Privilege Escalation
*   **Payload 11 (PrivEsc_AdminCreate)**: Normal user trying to declare themselves as an admin via the profile endpoint.
    *   *Target*: `/users/user_john/public/profile`
    *   *Payload*: `{ "uid": "user_john", "displayName": "Attacker", "role": "admin" }`
    *   *Expected*: `PERMISSION_DENIED`
*   **Payload 12 (PrivEsc_ClaimSpoof)**: Forged authentication request with non-verified email or spoofed admin claim.
    *   *Access*: Read-Write operations
    *   *Expected*: `PERMISSION_DENIED`

---

## Test Runner Sandbox

Included below is a mock unit-test workspace structure `firestore.rules.test.ts` to execute locally against the security emulator.

```typescript
import { initializeTestEnvironment, RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, setDoc, getDoc, updateDoc } from "firebase/firestore";

let testEnv: RulesTestEnvironment;

describe("The Vault Security Rules validation suite", () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: "gen-lang-client-0591361002",
      firestore: {},
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  test("Blocked unauthenticated writes to owner trades (Payload 1)", async () => {
    const unauthedDb = testEnv.unauthenticatedContext().firestore();
    const tradeRef = doc(unauthedDb, "users/attacker_uid/trades/trade_1");
    await expect(setDoc(tradeRef, {
      id: "trade_1",
      ownerId: "attacker_uid",
      symbol: "BTC/USD",
      category: "Crypto",
      direction: "BUY",
      entryPrice: 65000,
      exitPrice: 66000,
      size: 1,
      pnlPercent: 1.5,
      notes: "Hacked"
    })).rejects.toThrow();
  });

  test("Prevent user from writing another's ownerId (Payload 2)", async () => {
    const userJohn = testEnv.authenticatedContext("user_john").firestore();
    const tradeRef = doc(userJohn, "users/user_john/trades/trade_2");
    await expect(setDoc(tradeRef, {
      id: "trade_2",
      ownerId: "user_jane", // Mismatch
      symbol: "BTC/USD",
      category: "Crypto",
      direction: "BUY",
      entryPrice: 65000,
      exitPrice: 66000,
      size: 1,
      pnlPercent: 1.5,
      notes: "Attacking ownership reference"
    })).rejects.toThrow();
  });

  test("Prevent altering ownerId on updates (Payload 3)", async () => {
    const userJohn = testEnv.authenticatedContext("user_john").firestore();
    const tradeRef = doc(userJohn, "users/user_john/trades/trade_john_1");
    await expect(updateDoc(tradeRef, {
      ownerId: "user_jane"
    })).rejects.toThrow();
  });
});
```
