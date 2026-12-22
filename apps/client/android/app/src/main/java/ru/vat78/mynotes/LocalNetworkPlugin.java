package ru.vat78.mynotes;

import android.Manifest;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.RouteInfo;
import android.os.Build;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;

@CapacitorPlugin(name = "LocalNetwork", permissions = {
    @Permission(alias = "localNetwork", strings = { Manifest.permission.ACCESS_LOCAL_NETWORK })
})
public class LocalNetworkPlugin extends Plugin {
    private static final String ALIAS = "localNetwork";
    private static final String DENIED = "Разрешите доступ к локальной сети в настройках приложения Android.";
    private final List<PluginCall> awaitingPermission = new ArrayList<>();

    @PluginMethod
    public void ensureAccess(PluginCall call) {
        if (Build.VERSION.SDK_INT < 37 || getPermissionState(ALIAS) == PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        String hostname = call.getString("hostname");
        if (hostname == null || hostname.isEmpty()) {
            call.reject("Укажите адрес сервера.");
            return;
        }
        // DNS can block. Keep the bridge available for storage and other plugins.
        CompletableFuture.supplyAsync(() -> isLocalHost(hostname)).whenComplete((local, error) ->
            execute(() -> {
                if (error != null) {
                    call.reject("Не удалось проверить адрес локальной сети.");
                } else if (local) {
                    ensurePermission(call);
                } else {
                    call.resolve();
                }
            })
        );
    }

    private void ensurePermission(PluginCall call) {
        PermissionState state = getPermissionState(ALIAS);
        if (state == PermissionState.GRANTED) {
            call.resolve();
        } else if (!awaitingPermission.isEmpty()) {
            awaitingPermission.add(call);
        } else if (state == PermissionState.DENIED) {
            call.reject(DENIED);
        } else if (!Boolean.TRUE.equals(call.getBoolean("requestPermission", false))) {
            call.reject("Нажмите «Синхронизировать» или «Проверить соединение», чтобы разрешить доступ к локальной сети.");
        } else {
            awaitingPermission.add(call);
            requestPermissionForAlias(ALIAS, call, "onPermissionResult");
        }
    }

    @PermissionCallback
    private void onPermissionResult(PluginCall call) {
        execute(() -> {
            boolean granted = getPermissionState(ALIAS) == PermissionState.GRANTED;
            for (PluginCall waiting : awaitingPermission) {
                if (granted) waiting.resolve();
                else waiting.reject(DENIED);
            }
            awaitingPermission.clear();
        });
    }

    private boolean isLocalHost(String hostname) {
        String host = hostname.toLowerCase(Locale.ROOT);
        // Android already gates mDNS lookups for .local names.
        if (host.endsWith(".local") || host.endsWith(".local.")) return true;
        try {
            for (InetAddress address : InetAddress.getAllByName(host)) {
                if (address.isLoopbackAddress()) continue;
                byte[] bytes = address.getAddress();
                boolean uniqueLocalIpv6 = bytes.length == 16 && (bytes[0] & 0xfe) == 0xfc;
                if (address.isSiteLocalAddress() || address.isLinkLocalAddress() ||
                    uniqueLocalIpv6 || isOnLink(address)) return true;
            }
        } catch (UnknownHostException ignored) {
            // Let the HTTP request report ordinary DNS errors.
        }
        return false;
    }

    private boolean isOnLink(InetAddress address) {
        ConnectivityManager connectivity = getContext().getSystemService(ConnectivityManager.class);
        Network network = connectivity.getActiveNetwork();
        LinkProperties links = network == null ? null : connectivity.getLinkProperties(network);
        if (links == null) return false;
        for (RouteInfo route : links.getRoutes()) {
            if (!route.isDefaultRoute() && !route.hasGateway() && route.matches(address)) return true;
        }
        return false;
    }
}
