FROM eclipse-temurin:21-jdk AS build
WORKDIR /app
COPY .mvn .mvn
COPY mvnw pom.xml ./
RUN chmod +x mvnw && ./mvnw dependency:go-offline -B
COPY src src
RUN ./mvnw package -DskipTests -B

FROM eclipse-temurin:21-jre
WORKDIR /app
RUN mkdir -p /data
COPY --from=build /app/target/*.jar app.jar
EXPOSE 8080
ENV DB_URL="jdbc:h2:file:/data/socialdb;DB_CLOSE_ON_EXIT=FALSE;AUTO_RECONNECT=TRUE"
ENV H2_CONSOLE_ENABLED="false"
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
