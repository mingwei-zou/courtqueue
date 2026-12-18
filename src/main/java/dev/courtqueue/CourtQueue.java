package dev.courtqueue;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Map;
import java.util.List;
import java.util.UUID;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@SpringBootApplication
public class CourtQueue {
    public static void main(String[] args) {
        SpringApplication.run(CourtQueue.class, args);
    }
}

@RestController
@RequestMapping("/api/slots")
class SlotsController {
    private final Reservations reservations;

    SlotsController(Reservations reservations) {
        this.reservations = reservations;
    }

    @GetMapping
    List<Slot> list(@RequestParam String date) {
        if (!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw new IllegalArgumentException();
        return reservations.list(LocalDate.parse(date));
    }

    // X-User is a demo persona, not an authentication mechanism.
    @PostMapping("/{id}/{action}")
    ResponseEntity<String> change(@PathVariable String id, @PathVariable String action,
            @RequestHeader("X-User") String player, @RequestHeader("Idempotency-Key") String key) {
        if (!id.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}-[1-3]-(1[6-9]|2[01])")
                || !action.matches("join|cancel")
                || !player.matches("[a-z0-9-]{1,40}")
                || !UUID.fromString(key).toString().equalsIgnoreCase(key)) {
            throw new IllegalArgumentException();
        }
        LocalDate.parse(id.substring(0, 10));
        var reply = reservations.change(id, action, player, UUID.fromString(key));
        return ResponseEntity.status(reply.status()).contentType(MediaType.APPLICATION_JSON).body(reply.body());
    }

    @ExceptionHandler({IllegalArgumentException.class, DateTimeParseException.class,
            org.springframework.web.bind.ServletRequestBindingException.class})
    ResponseEntity<Map<String, String>> invalidRequest() {
        return ResponseEntity.badRequest().body(Map.of("error", "Invalid date, slot, action or request headers."));
    }
}
