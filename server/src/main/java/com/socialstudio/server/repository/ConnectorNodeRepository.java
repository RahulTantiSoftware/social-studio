package com.socialstudio.server.repository;

import com.socialstudio.server.domain.ConnectorNode;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.Optional;

public interface ConnectorNodeRepository extends JpaRepository<ConnectorNode, String> {
    Optional<ConnectorNode> findByName(String name);
}
