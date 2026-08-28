import { Component, OnDestroy, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Client } from '@stomp/stompjs';
import { Room, RoomEvent } from 'livekit-client';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.html',
})
export class App implements OnDestroy {
  private stompClient!: Client;
  private liveKitRoom: Room | null = null;

  // ============================================
  // ESTADO Y DATOS
  // ============================================
  public conectado = signal(false);
  public conectando = signal(false);
  public mensajes = signal<any[]>([]);
  public enVideollamada = signal(false);

  // Datos del formulario
  public remitente: string = '';
  public nuevoMensaje: string = '';
  public expedienteId: string = 'EXP-001';
  public puertoBackend: string = '8083';

  // Rol y controles
  public esAdmin: boolean = false;
  public microfonoActivo: boolean = true;
  public camaraActiva: boolean = true;

  // ============================================
  // LÓGICA DE CHAT (STOMP / WEBSOCKETS)
  // ============================================
  conectar() {
    if (!this.remitente) return;
    this.conectando.set(true);

    const websocketUrl = `ws://localhost:${this.puertoBackend}/ws-concilianet`;
    this.stompClient = new Client({ brokerURL: websocketUrl, reconnectDelay: 5000 });

    this.stompClient.onConnect = (frame) => {
      this.conectado.set(true);
      this.conectando.set(false);
      this.cargarHistorial();

      this.stompClient.subscribe(`/sala/${this.expedienteId}`, (mensajeRecibido) => {
        if (mensajeRecibido.body) {
          const nuevo = JSON.parse(mensajeRecibido.body);
          if (nuevo.esSistema) nuevo.mostrarTrans = false;
          this.mensajes.update((lista) => [...lista, nuevo]);
        }
      });
    };
    this.stompClient.activate();
  }

  async cargarHistorial() {
    try {
      const url = `http://localhost:${this.puertoBackend}/api/chat/historial/${this.expedienteId}`;
      const respuesta = await fetch(url);
      if (respuesta.ok) {
        const historial = await respuesta.json();
        historial.forEach((m: any) => {
          if (m.esSistema) m.mostrarTrans = false;
        });
        this.mensajes.set(historial);
      }
    } catch (error) {
      console.error('❌ Error al cargar historial:', error);
    }
  }

  enviarMensaje() {
    if (!this.nuevoMensaje || !this.remitente || !this.stompClient.connected) return;
    this.stompClient.publish({
      destination: `/app/chat/${this.expedienteId}`,
      body: JSON.stringify({ remitente: this.remitente, contenido: this.nuevoMensaje }),
    });
    this.nuevoMensaje = '';
  }

  // ============================================
  // VIDEOLLAMADA ESTILO TEAMS / ZOOM
  // ============================================
  async iniciarVideollamada() {
    this.enVideollamada.set(true);

    try {
      const urlConfig = `http://localhost:${this.puertoBackend}/api/audiencias/${this.expedienteId}/livekit-token?remitente=${this.remitente}&esAdmin=${this.esAdmin}`;
      const respuesta = await fetch(urlConfig);

      if (!respuesta.ok) throw new Error('No autorizado por el backend');
      const config = await respuesta.json();

      this.liveKitRoom = new Room();

      const mainSpeaker = document.querySelector('#main-speaker-container');
      const sidebar = document.querySelector('#sidebar-participants');

      if (mainSpeaker) mainSpeaker.innerHTML = '<span style="color: gray; font-size: 14px;">Esperando a los invitados...</span>';
      if (sidebar) sidebar.innerHTML = '';

      // Función unificada de asignación de tracks
      const manejarTrackSubscrito = (track: any, participant: any) => {
        const isLocal = participant.identity === this.liveKitRoom?.localParticipant.identity;
        const boxId = `media-box-${participant.identity}-${track.kind}`;

        if (track.kind === 'audio') {
          if (!isLocal) {
            const audioElement = track.attach();
            document.body.appendChild(audioElement);
          }
          return;
        }

        if (track.kind === 'video') {
          let targetContainer = document.querySelector(`#${boxId}`) as HTMLElement;

          if (!targetContainer) {
            targetContainer = document.createElement('div');
            targetContainer.id = boxId;
            targetContainer.style.position = 'relative';
            targetContainer.style.overflow = 'hidden';
            targetContainer.style.borderRadius = '8px';
            targetContainer.style.background = '#000';

            if (isLocal && sidebar) {
              targetContainer.style.width = '100%';
              targetContainer.style.height = '120px';
              sidebar.prepend(targetContainer);
            } else if (!isLocal && mainSpeaker) {
              targetContainer.style.width = '100%';
              targetContainer.style.height = '100%';
              if (mainSpeaker.innerHTML.includes('Esperando')) {
                mainSpeaker.innerHTML = '';
              }
              mainSpeaker.appendChild(targetContainer);
            }
          }

          // 🛡️ BOTÓN DE EXPULSAR (Restauramos la validación visual para que solo lo vea el Admin)
          if (this.esAdmin && !isLocal && !targetContainer.querySelector('.btn-expulsar')) {
            const btnExpulsar = document.createElement('button');
            btnExpulsar.className = 'btn-expulsar';
            btnExpulsar.innerText = '❌ Sacar';
            btnExpulsar.title = 'Expulsar de la audiencia';
            btnExpulsar.style.position = 'absolute';
            btnExpulsar.style.top = '10px';
            btnExpulsar.style.right = '10px';
            btnExpulsar.style.zIndex = '20';
            btnExpulsar.style.background = '#d32f2f'; // Rojo
            btnExpulsar.style.color = 'white';
            btnExpulsar.style.border = 'none';
            btnExpulsar.style.padding = '5px 10px';
            btnExpulsar.style.borderRadius = '5px';
            btnExpulsar.style.cursor = 'pointer';
            btnExpulsar.style.fontWeight = 'bold';

            btnExpulsar.onclick = () => {
              this.expulsarUsuario(participant.identity);
            };

            targetContainer.appendChild(btnExpulsar);
          }

          if (targetContainer.querySelector('video')) return;

          const element = track.attach();
          targetContainer.appendChild(element);

          if (element instanceof HTMLVideoElement) {
            element.autoplay = true;
            element.playsInline = true;
            if (isLocal) element.muted = true;
            element.style.width = '100%';
            element.style.height = '100%';
            element.style.objectFit = 'cover';
            element.style.display = 'block';
          }
        }
      };

      this.liveKitRoom.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
        manejarTrackSubscrito(track, participant);
      });

      this.liveKitRoom.on(RoomEvent.ParticipantDisconnected, (participant) => {
        const boxes = document.querySelectorAll(`[id*="${participant.identity}"]`);
        boxes.forEach(b => b.remove());
      });

      this.liveKitRoom.on(RoomEvent.Disconnected, () => {
        // 1. Mostrar alerta al usuario
        alert('Has sido desconectado de la sala (Expulsado o audiencia finalizada).');
        
        // 2. Limpiar forzosamente el HTML por si Angular se queda congelado
        const mainSpeaker = document.querySelector('#main-speaker-container');
        const sidebar = document.querySelector('#sidebar-participants');
        if (mainSpeaker) mainSpeaker.innerHTML = '';
        if (sidebar) sidebar.innerHTML = '';
        
        // 3. Forzar el apagado de la cámara local
        if (this.liveKitRoom) {
          this.liveKitRoom.disconnect();
        }

        // 4. Recargar la página para limpiar toda la sesión de memoria y devolverlo al inicio
        window.location.reload();
      });

      await this.liveKitRoom.connect(config.liveKitUrl, config.token);
      
      await this.liveKitRoom.localParticipant.enableCameraAndMicrophone();
      this.microfonoActivo = true;
      this.camaraActiva = true;

      const localP = this.liveKitRoom.localParticipant;
      localP.videoTrackPublications.forEach((pub) => {
        if (pub.track) manejarTrackSubscrito(pub.track, localP);
      });

      localP.on('localTrackPublished', (pub) => {
        if (pub.track) manejarTrackSubscrito(pub.track, localP);
      });

    } catch (error) {
      console.error('❌ Error al conectar con LiveKit:', error);
      this.enVideollamada.set(false);
    }
  }

  // ============================================
  // CONTROLES Y ACCIONES DE ADMIN
  // ============================================
  async toggleMicrofono() {
    if (!this.liveKitRoom) return;
    this.microfonoActivo = !this.microfonoActivo;
    await this.liveKitRoom.localParticipant.setMicrophoneEnabled(this.microfonoActivo);
  }

  async toggleCamara() {
    if (!this.liveKitRoom) return;
    this.camaraActiva = !this.camaraActiva;
    await this.liveKitRoom.localParticipant.setCameraEnabled(this.camaraActiva);
  }

  copiarLinkInvitacion() {
    navigator.clipboard.writeText(window.location.href).then(() => {
      alert('📋 ¡Link copiado al portapapeles!');
    });
  }

  // 🛡️ ACCIÓN CORREGIDA: Expulsar Usuario
  async expulsarUsuario(participantIdentity: string) {
    try {
      // Truco para que el backend valide al usuario como administrador real:
      const nombreSeguro = this.esAdmin ? `${this.remitente} (Admin)` : this.remitente;
      
      const url = `http://localhost:${this.puertoBackend}/api/audiencias/${this.expedienteId}/expulsar?identity=${participantIdentity}&remitenteSolicitante=${nombreSeguro}`;
      const respuesta = await fetch(url, { method: 'POST' });

      if (respuesta.ok) {
        alert(`✅ Usuario expulsado de la sala.`);
      } else {
        const errorMsg = await respuesta.text();
        alert(`❌ ACCESO DENEGADO:\n${errorMsg}`);
      }
    } catch (error) {
      console.error('❌ Error al expulsar:', error);
    }
  }

  // 🎥 NUEVA ACCIÓN: Iniciar Grabación con Egress
  async iniciarGrabacionServidor() {
    try {
      // Aplicamos el mismo truco de seguridad para la grabación
      const nombreSeguro = this.esAdmin ? `${this.remitente} (Admin)` : this.remitente;

      const url = `http://localhost:${this.puertoBackend}/api/audiencias/${this.expedienteId}/iniciar-grabacion?remitenteSolicitante=${nombreSeguro}`;
      const respuesta = await fetch(url, { method: 'POST' });

      if (respuesta.ok) {
        const mensaje = await respuesta.text();
        alert(mensaje); // Mostrará "🎥 Grabación iniciada. Egress ID: ..."
      } else {
        const errorMsg = await respuesta.text();
        alert(`❌ Error al intentar grabar:\n${errorMsg}`);
      }
    } catch (error) {
      console.error('❌ Error de red al intentar grabar:', error);
    }
  }

  async procesarTranscripcion() {
    try {
      const nombreSeguro = this.esAdmin ? `${this.remitente} (Admin)` : this.remitente;
      const url = `http://localhost:${this.puertoBackend}/api/audiencias/${this.expedienteId}/procesar-transcripcion?remitenteSolicitante=${nombreSeguro}`;
      
      alert('⏳ Iniciando extracción de audio e inteligencia artificial. Esto puede tardar unos segundos...');
      
      const respuesta = await fetch(url, { method: 'POST' });
      const mensaje = await respuesta.text();
      
      if (respuesta.ok) {
        alert(mensaje); // Mostrará éxito
      } else {
        alert(`❌ Error:\n${mensaje}`);
      }
    } catch (error) {
      console.error('❌ Error de red al procesar:', error);
    }
  }

  async colgarVideollamada() {
    if (this.liveKitRoom) {
      this.liveKitRoom.disconnect();
      this.liveKitRoom = null;
    }
    this.enVideollamada.set(false);
  }

  desconectar() {
    this.colgarVideollamada();
    if (this.stompClient && this.stompClient.active) this.stompClient.deactivate();
    this.conectado.set(false);
    this.conectando.set(false);
  }

  ngOnDestroy() {
    this.desconectar();
  }
}