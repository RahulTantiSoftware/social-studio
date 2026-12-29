FROM eclipse-temurin:21-jdk-jammy AS build
WORKDIR /app

COPY .mvn .mvn
COPY mvnw pom.xml ./
RUN chmod +x mvnw && ./mvnw dependency:go-offline -B

COPY src src
# Hard security gate: never allow local secrets into the Docker image
RUN rm -f src/main/resources/application-local.* \
    && ./mvnw package -DskipTests -B \
    && ! jar tf target/*.jar | grep -qi "application-local"

FROM eclipse-temurin:21-jre-jammy
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 1001 -s /bin/sh spring \
    && mkdir -p /data \
    && chown -R spring:spring /app /data

COPY --from=build --chown=spring:spring /app/target/*.jar /app/app.jar

USER spring
EXPOSE 8080

ENV PORT=8080 \
    DB_URL="jdbc:h2:file:/data/socialdb;DB_CLOSE_ON_EXIT=FALSE;AUTO_RECONNECT=TRUE" \
    H2_CONSOLE_ENABLED="false" \
    JAVA_OPTS="-XX:MaxRAMPercentage=75.0 -Djava.security.egd=file:/dev/./urandom"

HEALTHCHECK --interval=20s --timeout=5s --start-period=45s --retries=5 \
    CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/app.jar"]
