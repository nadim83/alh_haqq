const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_alhaqq_123";
const BOB_UID = "bob_alhaqq_456";

const [emulatorHost, emulatorPortStr] = (
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"
).split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user: cannot read or write any user collections", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const past = new Date(Date.now() - 1000);

  await assertFails(unauthDb.collection(`users/${ALICE_UID}/bookmarks`).get());
  await assertFails(unauthDb.collection(`users/${ALICE_UID}/saved_qa`).get());
  await assertFails(unauthDb.collection(`users/${ALICE_UID}/research_cache`).get());
  await assertFails(
    unauthDb.collection(`users/${ALICE_UID}/bookmarks`).doc("t_001").set({
      userId: ALICE_UID,
      topicId: "t_001",
      createdAt: past,
      updatedAt: past,
    })
  );
});

test("Authenticated owner: preferences, bookmarks, saved_qa, and research_cache CRUD succeeds", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 5000);
  const updated = new Date(Date.now() - 1000);

  // 1. Preferences create + partial update
  await assertSucceeds(
    aliceDb.collection(`users/${ALICE_UID}/preferences`).doc("settings").set({
      userId: ALICE_UID,
      darkTheme: true,
      knowledgeSeedVersion: 1,
      createdAt: created,
      updatedAt: created,
    })
  );
  await assertSucceeds(
    aliceDb.collection(`users/${ALICE_UID}/preferences`).doc("settings").update({
      darkTheme: false,
      updatedAt: updated,
    })
  );

  // Reject non-settings preference doc ID
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/preferences`).doc("other").set({
      userId: ALICE_UID,
      darkTheme: true,
      knowledgeSeedVersion: 1,
      createdAt: created,
      updatedAt: created,
    })
  );

  // 2. Bookmarks create, list, delete
  await assertSucceeds(
    aliceDb.collection(`users/${ALICE_UID}/bookmarks`).doc("t_001").set({
      userId: ALICE_UID,
      topicId: "t_001",
      titleBn: "তাওহীদ",
      category: "AQEEDAH",
      createdAt: created,
      updatedAt: created,
    })
  );
  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/bookmarks`).get());
  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/bookmarks`).doc("t_001").delete());

  // 3. Saved QA create (without @DocumentId 'id' key), list, delete
  await assertSucceeds(
    aliceDb.collection(`users/${ALICE_UID}/saved_qa`).doc("qa_auto_1").set({
      userId: ALICE_UID,
      localRoomId: 7,
      question: "হালাল সম্পর্কে কুরআনে কী বলা হয়েছে?",
      answer: "সূরা বাকারা ২:১৬৮...",
      mode: "QA",
      subtitle: "স্কলারলি প্রশ্নোত্তর",
      createdAt: created,
      updatedAt: created,
    })
  );
  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/saved_qa`).get());

  // 4. Research cache create + update (preserving createdAt & cacheKey)
  await assertSucceeds(
    aliceDb.collection(`users/${ALICE_UID}/research_cache`).doc("hash_halal_v2").set({
      userId: ALICE_UID,
      cacheKey: "ALLREL_SEARCH_V2_হালাল",
      topicType: "ALL_RELIGIONS",
      title: "হালাল ও পবিত্র খাদ্য",
      searchText: "হালাল halal food",
      payload: "{\"topicTitleBn\":\"হালাল\"}",
      createdAt: created,
      updatedAt: created,
    })
  );
  await assertSucceeds(
    aliceDb.collection(`users/${ALICE_UID}/research_cache`).doc("hash_halal_v2").update({
      payload: "{\"topicTitleBn\":\"হালাল ও হারাম\"}",
      updatedAt: updated,
    })
  );
  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/research_cache`).get());
});

test("Cross-user isolation & invalid payload bounds are strictly denied", async () => {
  const created = new Date(Date.now() - 5000);
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.collection(`users/${BOB_UID}/research_cache`).doc("bob_entry").set({
      userId: BOB_UID,
      cacheKey: "ALLREL_SEARCH_V2_নামায",
      topicType: "ALL_RELIGIONS",
      payload: "{\"topicTitleBn\":\"নামায\"}",
      createdAt: created,
      updatedAt: created,
    });
    await db.collection(`users/${BOB_UID}/saved_qa`).doc("bob_qa").set({
      userId: BOB_UID,
      question: "Bob Q",
      answer: "Bob A",
      mode: "QA",
      createdAt: created,
      updatedAt: created,
    });
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();

  // Cross-user get, list, update, delete must fail
  await assertFails(aliceDb.collection(`users/${BOB_UID}/research_cache`).get());
  await assertFails(aliceDb.collection(`users/${BOB_UID}/research_cache`).doc("bob_entry").get());
  await assertFails(aliceDb.collection(`users/${BOB_UID}/saved_qa`).doc("bob_qa").get());
  await assertFails(aliceDb.collection(`users/${BOB_UID}/saved_qa`).doc("bob_qa").delete());

  // Spoofed userId inside own subcollection must fail
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/bookmarks`).doc("t_002").set({
      userId: BOB_UID,
      topicId: "t_002",
      createdAt: created,
      updatedAt: created,
    })
  );

  // @DocumentId 'id' ghost field must fail
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/saved_qa`).doc("qa_ghost").set({
      id: "qa_ghost",
      userId: ALICE_UID,
      question: "Q",
      answer: "A",
      mode: "QA",
      createdAt: created,
      updatedAt: created,
    })
  );

  // Invalid mode enum must fail
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/saved_qa`).doc("qa_bad_mode").set({
      userId: ALICE_UID,
      question: "Q",
      answer: "A",
      mode: "ADMIN_OVERRIDE",
      createdAt: created,
      updatedAt: created,
    })
  );

  // Immutable createdAt mutation on update must fail
  await assertSucceeds(
    aliceDb.collection(`users/${ALICE_UID}/research_cache`).doc("hash_1").set({
      userId: ALICE_UID,
      cacheKey: "K1",
      topicType: "TOPIC",
      payload: "{}",
      createdAt: created,
      updatedAt: created,
    })
  );
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/research_cache`).doc("hash_1").update({
      createdAt: new Date(Date.now() - 100),
      updatedAt: new Date(Date.now() - 100),
    })
  );

  // Future timestamp must fail
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/bookmarks`).doc("t_future").set({
      userId: ALICE_UID,
      topicId: "t_future",
      createdAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() + 60000),
    })
  );
});
