# 使用云端镜像仓库更新片刻

镜像仓库保存的是片刻服务端程序，不上传 NAS 里的任何视频、索引、收藏或播放记录。视频和数据库仍然留在 NAS。

云端仓库已经发布：[github.com/qq178638/pianke-nas](https://github.com/qq178638/pianke-nas)。GitHub Actions 已成功构建并推送 `linux/amd64` 与 `linux/arm64` 镜像到公开的 GitHub Container Registry（GHCR），不需要在 NAS 上编译。

当前可直接使用：

```text
ghcr.io/qq178638/pianke-nas:1.0.6
ghcr.io/qq178638/pianke-nas:latest
```

`latest` 已匿名验证包含 amd64 与 arm64 两种架构。

## 后续发布新版

1. 在 GitHub 创建一个仓库，把本项目源代码推送到该仓库。`dist/`、本机密钥、转码缓存和演示视频已被忽略，不需要上传。
2. 打开仓库的 **Actions**，允许运行工作流。
3. 打开 **Publish Pianke NAS image → Run workflow**，输入版本号，例如 `1.0.5`。
4. 等待构建完成。镜像会推送到：

   ```text
   ghcr.io/GitHub用户名/pianke-nas:1.0.5
   ghcr.io/GitHub用户名/pianke-nas:latest
   ```

5. 第一次发布后，在 GitHub 的 **Packages → pianke-nas → Package settings** 中把可见性设为 Public。公开镜像可以让绿联云直接拉取；Private 镜像则需要在 NAS 的镜像仓库登录设置中填写 GitHub 用户名和只读令牌。
6. 也可以在仓库推送 `v1.0.5` 标签触发相同构建；工作流会生成 `1.0.5` 与 `latest` 两个标签。`1.0.5` 是不可变版本，`latest` 会指向最新发布的版本。

## 绿联云 Compose 配置

复制 `docker-compose.registry.yml` 或本目录的 Compose 模板，只需要修改视频目录：

```yaml
services:
  pianke:
    image: ghcr.io/qq178638/pianke-nas:latest
    # 其余端口、卷和环境变量保持原有配置
```

第一次创建项目后，日常更新有两种方式：

- **手动且稳妥**：云端发布新版本后，在绿联云 Docker 中心打开原 `pianke` 项目，点击重新部署或拉取最新镜像并重建。Compose 会按 NAS 架构自动选择 amd64 或 arm64 镜像。
- **固定版本**：把 `latest` 改成 `1.0.5`、`1.0.6` 等版本号。需要更新时才修改版本并重新部署，适合不希望运行中突然升级的情况。

如果绿联云界面不会重新拉取同名 `latest` 标签，可以先把 `image:` 改成新的不可变版本再部署；这样一定会触发重新创建容器。

## 自动更新

绿联云 Docker 中心可以额外运行 Watchtower，只监控 `pianke`：

```yaml
services:
  watchtower:
    image: nickfedor/watchtower:latest
    restart: unless-stopped
    environment:
      TZ: Asia/Hong_Kong
      WATCHTOWER_CLEANUP: "true"
      WATCHTOWER_LABEL_ENABLE: "true"
      WATCHTOWER_POLL_INTERVAL: "3600"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock

  pianke:
    image: ghcr.io/qq178638/pianke-nas:latest
    labels:
      com.centurylinklabs.watchtower.enable: "true"
    # 原有端口、卷和环境变量
```

Watchtower 挂载 Docker socket 后拥有管理本机容器的权限，只应从可信镜像运行。自动更新会增加观看过程中重启服务的可能，因此更推荐使用不可变版本号手动更新；服务端镜像更新也只负责后台和网页，安卓界面仍通过覆盖安装 APK 更新。

## 其他镜像仓库

同一份 Dockerfile 可以推送到其他支持 OCI 镜像的仓库，例如阿里云容器镜像服务 ACR、Docker Hub、腾讯云 TCR。只需替换登录步骤、镜像地址和访问凭据；绿联云侧的 Compose 只需修改 `image:`。国内网络访问 GHCR 不稳定时，ACR 个人版通常更容易直连。
