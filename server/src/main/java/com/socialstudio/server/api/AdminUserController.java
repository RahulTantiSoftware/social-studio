package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.UserRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;

@RestController
@RequestMapping("/api/admin/users")
public class AdminUserController {

    public record CreateUserRequest(
            @NotBlank @Size(min = 3, max = 64) String username,
            @NotBlank @Size(min = 6, max = 128) String password,
            String channelName,
            User.Role role
    ) {}

    public record UpdateUserRequest(
            String channelName,
            String email,
            Boolean active,
            @Size(min = 6, max = 128) String newPassword,
            String subscriptionStatus,
            String subscriptionPlan,
            Integer subscriptionDays,
            Integer dailyVideoLimit
    ) {}

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;

    public AdminUserController(UserRepository userRepository, PasswordEncoder passwordEncoder) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
    }

    @GetMapping
    public List<UserDto> listUsers() {
        return userRepository.findAll().stream().map(UserDto::from).toList();
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public UserDto createUser(@Valid @RequestBody CreateUserRequest request) {
        String normalized = request.username().trim();
        if (userRepository.existsByUsername(normalized)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Username already exists");
        }
        User user = new User();
        user.setUsername(normalized);
        user.setPasswordHash(passwordEncoder.encode(request.password()));
        user.setChannelName(request.channelName() != null ? request.channelName().trim() : normalized);
        user.setRole(request.role() != null ? request.role() : User.Role.OPERATOR);
        user.setActive(true);
        return UserDto.from(userRepository.save(user));
    }

    @PatchMapping("/{id}")
    public UserDto updateUser(@PathVariable String id, @Valid @RequestBody UpdateUserRequest request) {
        User user = userRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if (request.channelName() != null) {
            user.setChannelName(request.channelName().trim());
        }
        if (request.email() != null) {
            String trimmedEmail = request.email().trim().toLowerCase();
            user.setEmail(trimmedEmail.isEmpty() ? null : trimmedEmail);
        }
        if (request.active() != null) {
            user.setActive(request.active());
            if (!request.active()) {
                user.bumpTokenVersion();
            }
        }
        if (request.newPassword() != null && !request.newPassword().isBlank()) {
            user.setPasswordHash(passwordEncoder.encode(request.newPassword()));
            user.bumpTokenVersion();
        }
        if (request.subscriptionStatus() != null && !request.subscriptionStatus().isBlank()) {
            String st = request.subscriptionStatus().trim().toUpperCase();
            if (!List.of("ACTIVE", "PENDING", "INACTIVE", "WAITLIST").contains(st)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid subscriptionStatus");
            }
            user.setSubscriptionStatus(st);
            if (!"ACTIVE".equals(st)) {
                user.setSubscriptionExpiresAt(null);
            }
        }
        if (request.subscriptionPlan() != null && !request.subscriptionPlan().isBlank()) {
            user.setSubscriptionPlan(request.subscriptionPlan().trim().toUpperCase());
        }
        if (request.subscriptionDays() != null) {
            if (request.subscriptionDays() > 0) {
                user.setSubscriptionExpiresAt(Instant.now().plus(request.subscriptionDays(), ChronoUnit.DAYS));
            } else {
                user.setSubscriptionExpiresAt(null);
            }
        }
        if (request.dailyVideoLimit() != null) {
            if (request.dailyVideoLimit() < 1 || request.dailyVideoLimit() > 100) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "dailyVideoLimit must be between 1 and 100");
            }
            user.setDailyVideoLimit(request.dailyVideoLimit());
        }
        return UserDto.from(userRepository.save(user));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteUser(@PathVariable String id) {
        if (!userRepository.existsById(id)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found");
        }
        userRepository.deleteById(id);
    }
}
