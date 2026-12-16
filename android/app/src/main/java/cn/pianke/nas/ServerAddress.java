package cn.pianke.nas;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** Accepts the short form a person would type, such as 192.168.1.20:8686. */
final class ServerAddress {
    private ServerAddress() {}

    static String normalize(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            throw new IllegalArgumentException("先填上 NAS 的局域网地址");
        }

        String value = raw.trim();
        if (!value.matches("(?i)^[a-z][a-z0-9+.-]*://.*")) {
            value = "http://" + value;
        }

        final URI uri;
        try {
            uri = new URI(value).normalize();
        } catch (URISyntaxException error) {
            throw new IllegalArgumentException("地址格式不太对，试试 192.168.1.20:8686");
        }

        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            throw new IllegalArgumentException("只支持连接 http 或 https 的 NAS 地址");
        }
        if (uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new IllegalArgumentException("只需要填写 NAS 的地址和端口");
        }
        String path = uri.getRawPath();
        if (path != null && !path.isEmpty() && !path.equals("/")) {
            throw new IllegalArgumentException("请填写 NAS 地址和端口，不要带 / 后面的路径");
        }
        String host = uri.getHost();
        if (host == null || host.trim().isEmpty()) {
            throw new IllegalArgumentException("找不到地址里的 NAS 主机名");
        }
        if (host.startsWith("[") && host.endsWith("]")) {
            host = host.substring(1, host.length() - 1);
        }

        int port = uri.getPort();
        if (port == -1) {
            port = scheme.equals("https") ? 443 : 8686;
        }
        if (port < 1 || port > 65535) {
            throw new IllegalArgumentException("端口需要在 1 到 65535 之间");
        }

        String formattedHost = host.contains(":") ? "[" + host + "]" : host.toLowerCase(Locale.ROOT);
        return scheme + "://" + formattedHost + ":" + port;
    }
}
