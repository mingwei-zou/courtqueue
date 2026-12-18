package dev.courtqueue;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.LocalDate;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

record Slot(String id, int court, String start, String owner, List<String> queue) {
    static Slot from(String id, List<String> players) {
        return new Slot(id, Integer.parseInt(id.substring(11, 12)), id.substring(13) + ":00",
                players.isEmpty() ? null : players.getFirst(),
                players.isEmpty() ? List.of() : players.subList(1, players.size()));
    }
}

record Reply(int status, String body) {}

@Service
class Reservations {
    private final JdbcTemplate db;
    private final ObjectMapper json;

    Reservations(JdbcTemplate db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    List<Slot> list(LocalDate date) {
        // Read the entire day in one PostgreSQL snapshot, including the FIFO order.
        Map<String, List<String>> rosters = new HashMap<>();
        db.query("""
                SELECT slot_id, player FROM ticket
                WHERE slot_id BETWEEN ? AND ? ORDER BY slot_id, arrival
                """, rs -> {
                    rosters.computeIfAbsent(rs.getString(1), k -> new ArrayList<>()).add(rs.getString(2));
                }, date + "-1-16", date + "-3-21");

        var slots = new ArrayList<Slot>();
        for (int hour = 16; hour <= 21; hour++) {
            for (int court = 1; court <= 3; court++) {
                var id = date + "-" + court + "-" + hour;
                slots.add(Slot.from(id, rosters.getOrDefault(id, List.of())));
            }
        }
        return slots;
    }

    @Transactional
    public Reply change(String slot, String action, String player, UUID key) {
        String command = slot + "/" + action;
        // A concurrent replay waits for the original transaction to commit or roll back.
        int claimed = db.update("""
                INSERT INTO receipt(player, request_id, command) VALUES (?, ?, ?)
                ON CONFLICT DO NOTHING
                """, player, key, command);
        if (claimed == 0) {
            return db.queryForObject("SELECT * FROM receipt WHERE player = ? AND request_id = ?",
                    (rs, n) -> command.equals(rs.getString("command"))
                            ? new Reply(rs.getInt("status"), rs.getString("body"))
                            : new Reply(409, "{\"error\":\"Key already used for a different request.\"}"),
                    player, key);
        }

        db.update("INSERT INTO court_slot VALUES (?) ON CONFLICT DO NOTHING", slot);
        db.queryForObject("SELECT id FROM court_slot WHERE id = ? FOR UPDATE", String.class, slot);
        Reply reply;
        if (action.equals("join")) {
            db.update("INSERT INTO ticket(slot_id, player) VALUES (?, ?) ON CONFLICT DO NOTHING", slot, player);
            reply = snapshot(slot);
        } else if (db.update("DELETE FROM ticket WHERE slot_id = ? AND player = ?", slot, player) == 0) {
            reply = new Reply(403, "{\"error\":\"You have no reservation or waitlist entry here.\"}");
        } else {
            reply = snapshot(slot);
        }
        db.update("UPDATE receipt SET status = ?, body = ? WHERE player = ? AND request_id = ?",
                reply.status(), reply.body(), player, key);
        return reply;
    }

    private Reply snapshot(String slot) {
        var players = db.queryForList(
                "SELECT player FROM ticket WHERE slot_id = ? ORDER BY arrival", String.class, slot);
        try {
            return new Reply(200, json.writeValueAsString(Slot.from(slot, players)));
        } catch (JsonProcessingException failure) {
            throw new IllegalStateException("Could not encode slot response", failure);
        }
    }
}
