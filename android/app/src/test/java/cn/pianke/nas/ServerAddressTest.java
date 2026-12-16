package cn.pianke.nas;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

public final class ServerAddressTest {
    @Test
    public void addsHttpAndThePiankePortWhenOnlyAnIpIsEntered() {
        assertEquals("http://192.168.1.20:8686", ServerAddress.normalize("192.168.1.20"));
        assertEquals("http://192.168.1.20:8686", ServerAddress.normalize(" http://192.168.1.20/ "));
    }

    @Test
    public void keepsExplicitPortsAndHttpsDefaults() {
        assertEquals("http://nas.local:9000", ServerAddress.normalize("nas.local:9000"));
        assertEquals("https://nas.example.com:443", ServerAddress.normalize("https://nas.example.com"));
        assertEquals("http://[fe80::1]:8686", ServerAddress.normalize("http://[fe80::1]"));
    }

    @Test
    public void rejectsUnsupportedOrAmbiguousAddresses() {
        assertThrows(IllegalArgumentException.class, () -> ServerAddress.normalize(" "));
        assertThrows(IllegalArgumentException.class, () -> ServerAddress.normalize("ftp://192.168.1.2"));
        assertThrows(IllegalArgumentException.class, () -> ServerAddress.normalize("192.168.1.2:8686/pianke"));
        assertThrows(IllegalArgumentException.class, () -> ServerAddress.normalize("http://user@192.168.1.2:8686"));
    }
}
