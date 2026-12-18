package dev.courtqueue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.*;
import java.sql.DriverManager;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import static org.junit.jupiter.api.Assertions.*;

/** Real HTTP, real PostgreSQL. A disposable schema keeps the demo data untouched. */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReservationsTest {
    private final String schema = "cq_" + UUID.randomUUID().toString().replace("-", "");
    private final ObjectMapper json = new ObjectMapper();
    private final HttpClient client = HttpClient.newHttpClient();
    private ServletWebServerApplicationContext server;
    private String url;

    private void execute(String statement) throws Exception {
        var env = System.getenv();
        try (var db = DriverManager.getConnection(
                env.getOrDefault("DB_URL", "jdbc:postgresql://localhost:5432/courtqueue"),
                env.getOrDefault("DB_USER", "courtqueue"), env.getOrDefault("DB_PASSWORD", "courtqueue"));
             var sql = db.createStatement()) {
            sql.execute(statement);
        }
    }

    @BeforeAll
    void setup() throws Exception {
        execute("CREATE SCHEMA " + schema);
        start();
    }

    private void start() {
        server = (ServletWebServerApplicationContext) SpringApplication.run(CourtQueue.class,
                "--server.port=0", "--spring.datasource.hikari.schema=" + schema);
        url = "http://127.0.0.1:" + server.getWebServer().getPort() + "/api/slots";
    }

    @AfterAll
    void cleanup() throws Exception {
        client.close();
        if (server != null) server.close();
        execute("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    }

    private HttpResponse<String> post(String id, String action, String user, UUID key) throws Exception {
        var request = HttpRequest.newBuilder(URI.create(url + "/" + id + "/" + action))
                .header("X-User", user).header("Idempotency-Key", key.toString())
                .timeout(Duration.ofSeconds(20)).POST(HttpRequest.BodyPublishers.noBody()).build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private JsonNode read(String id) throws Exception {
        var req = HttpRequest.newBuilder(URI.create(url + "?date=" + id.substring(0, 10))).GET().build();
        var day = json.readTree(client.send(req, HttpResponse.BodyHandlers.ofString()).body());
        assertEquals(18, day.size());
        for (var slot : day) if (slot.get("id").asText().equals(id)) return slot;
        throw new AssertionError("Missing slot " + id);
    }

    @Test
    void hundredContendersOneOwnerAndFifoPromotion() throws Exception {
        String id = "2027-06-07-1-16";
        var start = new CyclicBarrier(100);
        var keys = new HashMap<String, UUID>();
        var replies = new HashMap<String, Future<HttpResponse<String>>>();
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 100; i++) {
                String user = "player-" + i;
                UUID key = UUID.randomUUID();
                keys.put(user, key);
                replies.put(user, pool.submit(() -> {
                    start.await(10, TimeUnit.SECONDS);
                    return post(id, "join", user, key);
                }));
            }
            for (var f : replies.values()) assertEquals(200, f.get().statusCode());
        }
        var before = read(id);
        var owner = before.get("owner").asText();
        var queue = before.get("queue");
        assertEquals(99, queue.size());
        var players = new HashSet<>(Set.of(owner));
        queue.forEach(p -> assertTrue(players.add(p.asText())));
        assertEquals(keys.keySet(), players);
        for (var user : keys.keySet()) {
            var original = replies.get(user).get().body();
            assertEquals(owner, json.readTree(original).get("owner").asText());
            assertEquals(original, post(id, "join", user, keys.get(user)).body());
        }
        assertEquals(before, read(id));
        assertEquals(403, post(id, "cancel", "outsider", UUID.randomUUID()).statusCode());
        assertEquals(before, read(id));
        assertEquals(200, post(id, "cancel", owner, UUID.randomUUID()).statusCode());
        var after = read(id);
        assertEquals(queue.get(0), after.get("owner"));
        assertEquals(98, after.get("queue").size());
        System.out.println("100 contenders: 1 owner, 99 queued; 100 retries unchanged; FIFO promoted, 98 queued.");
    }

    @Test
    void retrySurvivesRestartAndCannotChangeCommand() throws Exception {
        String id = "2027-06-07-2-17";
        UUID key = UUID.randomUUID();
        var original = post(id, "join", "maya", key);
        assertEquals(200, post(id, "join", "max", UUID.randomUUID()).statusCode());
        server.close();
        start();
        assertEquals(original.body(), post(id, "join", "maya", key).body());
        assertEquals(409, post(id, "cancel", "maya", key).statusCode());
        var state = read(id);
        assertEquals("maya", state.get("owner").asText());
        assertEquals("max", state.get("queue").get(0).asText());
    }

    @Test
    void queuedPlayerCanWithdrawWithoutDisplacingOwner() throws Exception {
        String id = "2027-06-07-3-19";
        for (String user : List.of("maya", "max", "leo", "max")) {
            assertEquals(200, post(id, "join", user, UUID.randomUUID()).statusCode());
        }
        assertEquals(2, read(id).get("queue").size());
        assertEquals(200, post(id, "cancel", "max", UUID.randomUUID()).statusCode());
        assertEquals("maya", read(id).get("owner").asText());
        assertEquals("leo", read(id).get("queue").get(0).asText());
        assertEquals(400, post("2027-02-31-1-16", "join", "maya", UUID.randomUUID()).statusCode());
    }
}
