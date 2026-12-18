/**
 * Shared Java transaction for the evidence files emitted by the client and server
 * generators. The reader accepts "complete" only after all named artifacts match.
 * Keep these helpers on Java 8's NIO APIs for legacy loaders.
 */
export const playtestRoundEvidenceJava = `
    private static String roundId = "";

    private static void writeEvidenceAtomically(Path path, String text) throws IOException {
        Path target = path.toAbsolutePath();
        Path temp = Files.createTempFile(target.getParent(), ".qa-", ".tmp");
        try {
            Files.write(temp, text.getBytes(StandardCharsets.UTF_8));
            // Do not fall back to a non-atomic success marker.
            Files.move(temp, target, java.nio.file.StandardCopyOption.ATOMIC_MOVE,
                java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    private static void publishRoundStatus(Path dir, String phase, String exitCode) throws IOException {
        String q = String.valueOf((char) 34);
        String body = "{" + q + "roundId" + q + ":" + q + roundId + q
            + "," + q + "phase" + q + ":" + q + phase + q
            + (exitCode == null ? "" : "," + q + "exitCode" + q + ":" + exitCode) + "}";
        writeEvidenceAtomically(dir.resolve("round-status.json"), body);
    }

    private static void writeSyncMarker(Path marker, int roundNo) throws IOException {
        writeEvidenceAtomically(marker, "round=" + roundNo + " roundId=" + roundId + " at=" + Instant.now() + nl());
    }

    private static String syncMarkerWitness(Path marker) {
        String owner = "";
        try {
            if (Files.isRegularFile(marker) && Files.size(marker) <= 512) {
                String text = new String(Files.readAllBytes(marker), StandardCharsets.UTF_8).trim();
                for (String part : text.split(" ")) {
                    if (part.startsWith("roundId=") && part.substring(8).matches("[a-f0-9-]{36}")) {
                        owner = part.substring(8);
                        break;
                    }
                }
            }
        } catch (IOException e) {
            // The waiter can still use an external marker locally; without an
            // observed identity it cannot prove a synchronized joint pass.
        }
        String q = String.valueOf((char) 34);
        return "[QA] WAITFILE_WITNESS {" + q + "path" + q + ":" + q
            + jsonEsc(marker.toAbsolutePath().normalize().toString()) + q + ","
            + q + "roundId" + q + ":" + q + owner + q + "}";
    }

    private static boolean beginRoundEvidence(Path dir, String exitFile) {
        try {
            Files.createDirectories(dir);
            // Retire the exit code for legacy readers, too.
            Files.deleteIfExists(dir.resolve(exitFile));
            roundId = java.util.UUID.randomUUID().toString();
            publishRoundStatus(dir, "running", null);
            return true;
        } catch (IOException e) {
            System.out.println("[QA] ERROR: cannot begin round evidence: " + e);
            return false;
        }
    }
`;
