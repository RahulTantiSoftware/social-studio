package com.socialstudio.server.api;

import com.socialstudio.server.api.dto.UserDto;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.UserRepository;
import com.socialstudio.server.security.JwtService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    public record LoginRequest(@NotBlank String username, @NotBlank String password) {}
    public record RegisterRequest(
            @NotBlank @Size(min = 3, max = 64) String username,
            @NotBlank @Size(min = 6, max = 128) String password,
            @NotBlank @Size(min = 2, max = 120) String channelName,
            @Size(max = 160) String contactInfo
    ) {}
    public record SubscriptionRequest(
            @NotBlank @Size(max = 32) String plan,
            @Size(max = 160) String contactInfo
    ) {}
    public record UpdateProfileRequest(
            @Size(min = 2, max = 120) String channelName,
            @Size(max = 160) String contactInfo,
            String currentPassword,
            @Size(min = 6, max = 128) String newPassword
    ) {}
    public record LoginResponse(String token, UserDto user) {}

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;

    public AuthController(UserRepository userRepository, PasswordEncoder passwordEncoder, JwtService jwtService) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
    }

    @PostMapping("/login")
    public LoginResponse login(@Valid @RequestBody LoginRequest request) {
        User user = userRepository.findByUsername(request.username().trim())
                .filter(User::isActive)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid username or password"));

        if (!passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid username or password");
        }

        String token = jwtService.generateToken(user);
        return new LoginResponse(token, UserDto.from(user));
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    public LoginResponse register(@Valid @RequestBody RegisterRequest request) {
        String normalized = request.username().trim().toLowerCase();
        if (!normalized.matches("^[a-z0-9._-]{3,64}$")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Username must be 3-64 letters, numbers, dots, underscores, or hyphens");
        }
        if (userRepository.existsByUsername(normalized)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Username is already taken");
        }
        User user = new User();
        user.setUsername(normalized);
        user.setPasswordHash(passwordEncoder.encode(request.password()));
        user.setChannelName(request.channelName().trim());
        user.setRole(User.Role.OPERATOR);
        user.setActive(true);
        user.setSubscriptionStatus("INACTIVE");
        user.setSubscriptionPlan("FREE");
        if (request.contactInfo() != null && !request.contactInfo().isBlank()) {
            user.setContactInfo(request.contactInfo().trim());
        }
        User saved = userRepository.save(user);
        String token = jwtService.generateToken(saved);
        return new LoginResponse(token, UserDto.from(saved));
    }

    @PostMapping("/subscription/request")
    public UserDto requestSubscription(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody SubscriptionRequest request
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        User user = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
        if (!user.isSubscribed()) {
            user.setSubscriptionStatus("PENDING");
        }
        user.setSubscriptionPlan(request.plan().trim().toUpperCase());
        if (request.contactInfo() != null && !request.contactInfo().isBlank()) {
            user.setContactInfo(request.contactInfo().trim());
        }
        return UserDto.from(userRepository.save(user));
    }

    @GetMapping("/me")
    public UserDto me(@AuthenticationPrincipal User user) {
        if (user == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        return UserDto.from(user);
    }

    @PatchMapping("/me")
    public UserDto updateProfile(
            @AuthenticationPrincipal User principal,
            @Valid @RequestBody UpdateProfileRequest request
    ) {
        if (principal == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        User user = userRepository.findById(principal.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        if (request.channelName() != null && !request.channelName().isBlank()) {
            user.setChannelName(request.channelName().trim());
        }
        if (request.contactInfo() != null) {
            String trimmed = request.contactInfo().trim();
            user.setContactInfo(trimmed.isEmpty() ? null : trimmed);
        }
        if (request.newPassword() != null && !request.newPassword().isBlank()) {
            if (request.currentPassword() == null || !passwordEncoder.matches(request.currentPassword(), user.getPasswordHash())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Current password is incorrect");
            }
            user.setPasswordHash(passwordEncoder.encode(request.newPassword()));
        }
        return UserDto.from(userRepository.save(user));
    }
}
